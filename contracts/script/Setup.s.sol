// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";
import {AgentSpendPolicy} from "../src/AgentSpendPolicy.sol";

/// Owner configures the agent's on-chain limits and allowed payee.
/// POLICY=0x.. AGENT=0x.. PAYEE=0x.. MAX_PER_TX=100000 MAX_PER_DAY=1000000 \
///   forge script script/Setup.s.sol --rpc-url hsk_testnet --broadcast --account deployer
contract Setup is Script {
    function run() external {
        AgentSpendPolicy p = AgentSpendPolicy(vm.envAddress("POLICY"));
        address agent = vm.envAddress("AGENT");
        vm.startBroadcast();
        p.setLimits(agent, uint128(vm.envUint("MAX_PER_TX")), uint128(vm.envUint("MAX_PER_DAY")));
        p.setPayee(agent, vm.envAddress("PAYEE"), true);
        vm.stopBroadcast();
    }
}
