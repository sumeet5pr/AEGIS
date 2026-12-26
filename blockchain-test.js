
require("dotenv").config();
const { ethers } = require("ethers");

async function main() {
  const rpcUrl = process.env.SEPOLIA_RPC_URL;
  const contractAddress = process.env.AEGIS_CONTRACT_ADDRESS;

  if (!rpcUrl || !contractAddress) {
    throw new Error("Missing configuration in .env");
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl);

  const network = await provider.getNetwork();
  console.log("Connected to network:", network.name);
  console.log("Chain ID:", network.chainId.toString());

  const code = await provider.getCode(contractAddress);

  if (code === "0x") {
    throw new Error("No contract found at this address on this network.");
  }

  console.log("Smart contract found!");
  console.log("Contract address:", contractAddress);
}

main().catch((error) => {
  console.error("Connection test failed:", error.message);
  process.exitCode = 1;
});
