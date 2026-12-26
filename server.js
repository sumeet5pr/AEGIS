
require('dotenv').config();

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const { ethers } = require('ethers');

// ==================================================
// 1. BLOCKCHAIN CONFIGURATION
// ==================================================

const RPC_URL = process.env.SEPOLIA_RPC_URL;
const CONTRACT_ADDRESS = process.env.AEGIS_CONTRACT_ADDRESS;
const PRIVATE_KEY = process.env.SEPOLIA_PRIVATE_KEY;

const CONTRACT_ABI = [
    'function owner() view returns (address)',
    'function recordImpact(bytes32 eventId, uint256 peakMilliG, bytes32 telemetryHash)',
    'event ImpactRecorded(bytes32 indexed eventId, uint256 peakMilliG, bytes32 telemetryHash, uint256 recordedAt)'
];

let provider = null;
let wallet = null;
let contract = null;
let blockchainReady = false;
let blockchainError = null;

if (RPC_URL && CONTRACT_ADDRESS && PRIVATE_KEY) {
    try {
        provider = new ethers.JsonRpcProvider(RPC_URL);
        wallet = new ethers.Wallet(PRIVATE_KEY, provider);

        contract = new ethers.Contract(
            CONTRACT_ADDRESS,
            CONTRACT_ABI,
            wallet
        );
    } catch (error) {
        blockchainError = error.message;
        console.error('Blockchain configuration error:', error.message);
    }
} else {
    blockchainError =
        'Missing blockchain settings in .env file.';

    console.error('⚠️ ' + blockchainError);
}

// Verify network, contract, and authorized wallet.
const blockchainInitialization = (async () => {
    if (!provider || !wallet || !contract) {
        return false;
    }

    try {
        const network = await provider.getNetwork();

        if (network.chainId !== 11155111n) {
            throw new Error(
                `Wrong network. Expected Sepolia chain ID 11155111; received ${network.chainId}.`
            );
        }

        const code = await provider.getCode(CONTRACT_ADDRESS);

        if (code === '0x') {
            throw new Error(
                'No contract found at the configured address on Sepolia.'
            );
        }

        const owner = await contract.owner();

        if (owner.toLowerCase() !== wallet.address.toLowerCase()) {
            throw new Error(
                'Backend wallet is not the contract owner. Use the deploying account key locally.'
            );
        }

        blockchainReady = true;
        blockchainError = null;

        console.log('✅ Connected to Ethereum Sepolia');
        console.log('📄 A.E.G.I.S. contract:', CONTRACT_ADDRESS);
        console.log('👛 Authorized wallet:', wallet.address);

        return true;
    } catch (error) {
        blockchainReady = false;
        blockchainError = error.shortMessage || error.message;

        console.error(
            '⚠️ Blockchain initialization failed:',
            blockchainError
        );

        console.error(
            'Sensor streaming can continue, but blockchain writes are disabled.'
        );

        return false;
    }
})();

// ==================================================
// 2. EXPRESS AND SOCKET.IO
// ==================================================

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '100kb' }));

let impactHistory = [];
let isImpact = false;
let impactCounter = 0;

// ==================================================
// 3. PAGE ROUTING
// ==================================================

app.get('/dashboard', (req, res) => {
    res.sendFile(
        path.join(__dirname, 'public', 'dashboard.html')
    );
});

app.get('/gyro', (req, res) => {
    res.sendFile(
        path.join(__dirname, 'public', 'gyro.html')
    );
});

app.get('/accel', (req, res) => {
    res.sendFile(
        path.join(__dirname, 'public', 'accel.html')
    );
});

app.get('/history', (req, res) => {
    res.sendFile(
        path.join(__dirname, 'public', 'history.html')
    );
});

// ==================================================
// 4. HISTORY AND BLOCKCHAIN STATUS APIs
// ==================================================

app.get('/api/history', (req, res) => {
    res.json(impactHistory);
});

app.get('/api/blockchain-status', async (req, res) => {
    const ready = await blockchainInitialization;

    if (!ready) {
        return res.status(503).json({
            configured: Boolean(
                RPC_URL && CONTRACT_ADDRESS && PRIVATE_KEY
            ),
            ready: false,
            network: 'Sepolia',
            contractAddress: CONTRACT_ADDRESS || null,
            message: blockchainError || 'Blockchain is not ready.'
        });
    }

    return res.json({
        configured: true,
        ready: true,
        network: 'Sepolia',
        contractAddress: CONTRACT_ADDRESS
    });
});

// ==================================================
// 5. RECORD IMPACT ON BLOCKCHAIN
// ==================================================

async function recordImpactOnBlockchain(record, sensorData) {
    try {
        const ready = await blockchainInitialization;

        if (!ready || !blockchainReady) {
            throw new Error(
                blockchainError || 'Blockchain is not ready.'
            );
        }

        // Create a unique ID for this impact event.
        const eventId = ethers.id(
            `${record.time}-${++impactCounter}-${JSON.stringify(sensorData)}`
        );

        // Hash the telemetry data; raw data stays off-chain.
        const telemetryJson = JSON.stringify({
            pitch: sensorData.pitch ?? null,
            roll: sensorData.roll ?? null,
            yaw: sensorData.yaw ?? null,
            ax: sensorData.ax ?? null,
            ay: sensorData.ay ?? null,
            az: sensorData.az ?? null,
            peakG: record.gForce,
            time: record.time
        });

        const telemetryHash = ethers.keccak256(
            ethers.toUtf8Bytes(telemetryJson)
        );

        // 1.25 G becomes 1250 milli-G.
        const peakMilliG = Math.round(record.gForce * 1000);

        record.blockchainStatus = 'PENDING_BLOCKCHAIN_WRITE';

        io.emit('blockchain-update', {
            time: record.time,
            gForce: record.gForce,
            status: record.blockchainStatus
        });

        console.log('📤 Sending impact transaction to Sepolia...');

        const tx = await contract.recordImpact(
            eventId,
            peakMilliG,
            telemetryHash
        );

        record.transactionHash = tx.hash;
        record.eventId = eventId;
        record.telemetryHash = telemetryHash;

        console.log('🧾 Transaction submitted:', tx.hash);

        // Wait for transaction confirmation.
        const receipt = await tx.wait();

        if (!receipt || receipt.status !== 1) {
            throw new Error(
                'The blockchain transaction was not successful.'
            );
        }

        record.blockchainStatus = 'CONFIRMED';
        record.status = 'CONFIRMED';
        record.blockNumber = receipt.blockNumber;
        record.explorerUrl =
            `https://sepolia.etherscan.io/tx/${tx.hash}`;

        console.log('\n==================================');
        console.log('✅ A.E.G.I.S. IMPACT RECORDED ON-CHAIN');
        console.log('Peak G:', record.gForce);
        console.log('Transaction:', tx.hash);
        console.log('Block:', receipt.blockNumber);
        console.log('Explorer:', record.explorerUrl);
        console.log('==================================\n');

        io.emit('blockchain-update', {
            time: record.time,
            gForce: record.gForce,
            status: record.blockchainStatus,
            transactionHash: record.transactionHash,
            blockNumber: record.blockNumber,
            explorerUrl: record.explorerUrl
        });

    } catch (error) {
        record.blockchainStatus = 'FAILED';
        record.status = 'BLOCKCHAIN_WRITE_FAILED';
        record.blockchainError =
            error.shortMessage ||
            error.message ||
            'Unknown blockchain error';

        console.error(
            '❌ Blockchain impact write failed:',
            record.blockchainError
        );

        io.emit('blockchain-update', {
            time: record.time,
            gForce: record.gForce,
            status: record.blockchainStatus,
            transactionHash: record.transactionHash || null,
            message: record.blockchainError
        });
    }
}

// ==================================================
// 6. LIVE ESP32 TELEMETRY AND IMPACT DETECTION
// ==================================================

app.post('/api/telemetry', (req, res) => {
    const data = req.body || {};
    const realG = Number(data.peakG);

    const validPeakG =
        Number.isFinite(realG) && realG >= 0;

    // Trigger only once during the 2.5-second alert window.
    if (validPeakG && realG > 1.5 && !isImpact) {
        isImpact = true;

        const impactTime = new Date().toISOString();

        console.log('\n==================================');
        console.log(
            `🚨 REAL HARDWARE IMPACT DETECTED: ${realG} G 🚨`
        );
        console.log('==================================\n');

        const record = {
            time: impactTime,
            gForce: realG,
            status: 'PENDING_BLOCKCHAIN_WRITE',
            blockchainStatus: 'PENDING_BLOCKCHAIN_WRITE'
        };

        impactHistory.unshift(record);

        // Keep history bounded in memory.
        if (impactHistory.length > 200) {
            impactHistory = impactHistory.slice(0, 200);
        }

        io.emit('impact-detected', {
            gForce: realG,
            time: impactTime,
            blockchainStatus: record.blockchainStatus
        });

        // Send the blockchain transaction asynchronously.
        // Sensor responses do not wait for blockchain confirmation.
        void recordImpactOnBlockchain(record, data);

        // Existing alert latch.
        setTimeout(() => {
            isImpact = false;
            io.emit('impact-cleared');
        }, 2500);
    }

    // Existing dashboard telemetry fields.
    const payload = {
        pitch: data.pitch,
        roll: data.roll,
        yaw: data.yaw,
        ax: data.ax,
        ay: data.ay,
        az: data.az,
        peakG: validPeakG ? realG : null,
        lat: (17.8967).toFixed(5),
        lng: (77.5112).toFixed(5),
        isImpact: isImpact
    };

    io.emit('sensor-data', payload);

    res.status(200).send('OK');
});

// ==================================================
// 7. 404 HANDLER
// ==================================================

app.use((req, res) => {
    res.status(404).sendFile(
        path.join(__dirname, 'public', 'error.html')
    );
});

// ==================================================
// 8. START SERVER
// ==================================================

server.listen(3000, '0.0.0.0', () => {
    console.log('🚀 Project A.E.G.I.S. Backend is ONLINE');
    console.log('📡 Listening for live ESP32 telemetry');
    console.log('🔗 Blockchain initialization is running');
});
