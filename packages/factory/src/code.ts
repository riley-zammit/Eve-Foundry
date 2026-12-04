// Every agent can run code: one `run_code` tool (agent/lib/run-code.ts) and the skill below. It
// runs in the session's sandbox, which reaches only package mirrors, so it works on files: what
// people attach, and tool results too long to show the model.

export const RUN_CODE_TOOL = "run_code";

// What the sandbox's Python starts with, besides the standard library. The model can pip install more.
export const CODE_PYTHON_PACKAGES = ["pandas", "numpy", "matplotlib", "openpyxl"];

// Where tools save a result too long to show the model, so code can read it.
export const LONG_RESULTS_DIRECTORY = "/workspace/.results";

export const RUN_CODE_SKILL = {
    name: "running_code",
    description: "Load before writing code to analyze, transform, or generate data and files, or to read a saved tool result.",
    content: `# Running code

Call \`run_code\` with a \`language\` (\`python\` or \`javascript\`) and the \`code\` to run. Each call runs a new script in the sandbox, starting in /workspace. Files stay between calls; variables don't, so save anything you need later to a file.

## Internet
The sandbox reaches only Ubuntu's, PyPI's, and npm's package servers. Everything else is blocked, so \`requests\`, \`urllib\`, and \`fetch\` can't load pages or call APIs. Get data with your other tools and connections, then work on it with code.

## What's installed
- Python 3 with ${CODE_PYTHON_PACKAGES.join(", ")}.
- JavaScript runs on Node.js as an ES module, so top-level \`await\` works.

## Installing more
Install what a task needs from your script: with \`subprocess.run([...], check=True)\` in Python, or \`execSync("...", { stdio: "inherit" })\` from \`node:child_process\` in JavaScript.
- Python packages: \`subprocess.run([sys.executable, "-m", "pip", "install", "<package>"], check=True)\`
- JavaScript packages: \`npm install <package>\`. Scripts start in /workspace, so it installs into /workspace/node_modules, where every script finds it. A static \`import\` loads before the install runs, so import the package in a later call, or with \`await import()\` after installing.
- Programs: \`sudo apt-get update\` once, then \`sudo DEBIAN_FRONTEND=noninteractive apt-get install -y <package>\`.

## Files
- Files people attach are under \`/workspace/.eve/attachments/<hash>/<name>\`. Use the exact path from the attachment label. Never overwrite an attachment.
- When a tool result is too long to show you, it's cut and the full result is saved under \`${LONG_RESULTS_DIRECTORY}/\`. The result names the file. Load it with code to search, count, filter, or summarize it, instead of asking for the data again.
- Write results under \`/workspace/out/\`.
- Pass image paths in \`show\` to look at charts or images your code made.

## Output
Print what you need to see, such as counts, summaries, and a few sample rows. Output past 2000 lines or 50KB is cut to its end, and the full output is saved to a file the result names.

## Long scripts
\`timeout\` defaults to 120 seconds and goes up to 600. Split longer work into steps that save their progress to files.

## Reporting
Tell the person what you found and the paths of any files you made. Don't paste the code unless they ask.
`,
};
