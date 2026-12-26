// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

contract AegisLogger {
    
    struct ImpactEvent {
        string timestamp;
        string sensorAlias;
        string location;
        string gForce;
    }

    // The immutable on-chain array of all critical events
    ImpactEvent[] public impacts;

    // Event emitted when a new log is written (useful for frontend listening)
    event ImpactLogged(string timestamp, string sensorAlias, string location, string gForce);

    // Function to write a new impact to the blockchain
    function logImpact(
        string memory _timestamp, 
        string memory _sensorAlias, 
        string memory _location, 
        string memory _gForce
    ) public {
        impacts.push(ImpactEvent(_timestamp, _sensorAlias, _location, _gForce));
        emit ImpactLogged(_timestamp, _sensorAlias, _location, _gForce);
    }

    // Helper to get the total number of logged events
    function getImpactCount() public view returns (uint256) {
        return impacts.length;
    }
}