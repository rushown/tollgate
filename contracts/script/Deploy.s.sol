// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {AgentSpendPolicy} from "../src/AgentSpendPolicy.sol";

/// forge script script/Deploy.s.sol --rpc-url hsk_testnet --broadcast --account deployer
/// (use `cast wallet import deployer --interactive` — never put keys on the command line)
contract Deploy is Script {
    function run() external {
        address owner = vm.envAddress("POLICY_OWNER");
        vm.startBroadcast();
        AgentSpendPolicy p = new AgentSpendPolicy(owner);
        vm.stopBroadcast();
        console.log("AgentSpendPolicy:", address(p));
    }
}
