import { parseUnits, formatUnits } from "viem";

/** All money is bigint base units. Never use JS floats for amounts. */
export const toUnits = (human: string, decimals: number): bigint => parseUnits(human, decimals);
export const fromUnits = (units: bigint, decimals: number): string => formatUnits(units, decimals);
