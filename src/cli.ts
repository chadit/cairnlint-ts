#!/usr/bin/env node
import { main } from "./main.ts";
import { tiers } from "./tiers.ts";

process.exitCode = await main(process.argv.slice(2), tiers);
