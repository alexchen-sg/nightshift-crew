import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const LOG_PATH = join("runs", "nightshift.log");

if (!existsSync(LOG_PATH)) {
  console.error(`Error: log file not found at ${LOG_PATH}`);
  process.exit(1);
}

const content = readFileSync(LOG_PATH, "utf8");
const lines = content.split("\n").filter(Boolean);

let completedPasses = 0;
let resumes = 0;
let firstStartTimestamp = null;
let completeTimestamp = null;

for (const line of lines) {
  if (line.includes("checkpoint_saved")) {
    completedPasses++;
  }
  if (line.includes("crew_start")) {
    if (line.includes("resumed=true")) {
      resumes++;
    }
    const match = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)/);
    if (match && !firstStartTimestamp) {
      firstStartTimestamp = match[1];
    }
  }
  if (line.includes("crew_complete")) {
    const match = line.match(/ended=(\S+)/);
    if (match) {
      completeTimestamp = match[1];
    } else {
      const tsMatch = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)/);
      if (tsMatch) completeTimestamp = tsMatch[1];
    }
  }
}

// Fallback if complete timestamp wasn't found in crew_complete line
if (!completeTimestamp && lines.length > 0) {
  const lastLine = lines[lines.length - 1];
  const match = lastLine.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)/);
  if (match) completeTimestamp = match[1];
}

let durationHours = 0;
if (firstStartTimestamp && completeTimestamp) {
  const startMs = new Date(firstStartTimestamp).getTime();
  const endMs = new Date(completeTimestamp).getTime();
  durationHours = (endMs - startMs) / (1000 * 60 * 60);
}

console.log("Night Shift Run Summary");
console.log("------------------------");
console.log(`Completed passes: ${completedPasses}`);
console.log(`Resumes:          ${resumes}`);
console.log(`First start:      ${firstStartTimestamp || "unknown"}`);
console.log(`Completion time:  ${completeTimestamp || "unknown"}`);
console.log(`Total duration:   ${durationHours.toFixed(2)} hours`);
