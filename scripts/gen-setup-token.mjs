import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const bytes = randomBytes(24);
const token = Array.from(bytes, (b) => chars[b % chars.length]).join("");

const outPath = resolve("src/setup-token.generated.js");
writeFileSync(outPath, `export const SETUP_TOKEN = ${JSON.stringify(token)};\n`, "utf8");

console.log("\n============================================================");
console.log("[fdroid-edge] 首次初始化口令 (Setup Token):");
console.log(token);
console.log("请在部署完成后打开 Worker 首页输入上方口令进入初始化向导。");
console.log("（若已完成过初始化，请忽略此口令，初始化入口已永久关闭）");
console.log("============================================================\n");
