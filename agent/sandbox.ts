import { CODE_PYTHON_PACKAGES, PLUGINS } from "@foundry/factory";
import { defineSandbox, type SandboxSession } from "eve/sandbox";
import { VercelSandbox } from "eve/sandbox/vercel";

// Every session runs in its own Vercel Sandbox, in production and on localhost alike. The model
// writes the code that runs there, so it reaches only the package mirrors below, enough to install
// programs with apt-get, Python packages with pip, and JavaScript packages with npm. Other data
// reaches the sandbox only as files our tools write.

// Ubuntu's mirrors come from the eve image's /etc/apt/sources.list.d/ubuntu.sources.
const PACKAGE_MIRRORS = ["archive.ubuntu.com", "security.ubuntu.com", "pypi.org", "files.pythonhosted.org", "registry.npmjs.org"];

// Everything plugins run is baked into the snapshot during the build, which has network access,
// so a factory can turn any plugin on without an install at chat time.

const VENV = "/workspace/.venv";
export const PYTHON = `${VENV}/bin/python`;

const pluginClis = Object.values(PLUGINS).flatMap((plugin) => plugin.clis);
const aptPackages = pluginClis.flatMap((cli) => cli.aptPackages);

async function installPlugins(sandbox: SandboxSession) {
    const packages = [...aptPackages, "python3-venv"].join(" ");
    await runOrThrow(sandbox, `sudo apt-get update && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${packages}`);
    // Ubuntu's own Python refuses pip installs, so the Custom code plugin gets a venv.
    await runOrThrow(sandbox, `python3 -m venv ${VENV} && ${VENV}/bin/pip install --no-cache-dir ${CODE_PYTHON_PACKAGES.join(" ")}`);
}

// Every command here is ours, never model input.
async function runOrThrow(sandbox: SandboxSession, command: string) {
    const result = await sandbox.run({ command });
    if (result.exitCode !== 0) {
        throw new Error(`Preparing the sandbox failed: ${result.stderr || result.stdout}`);
    }
}

export const environment = VercelSandbox.environment({ prepare: installPlugins });

export default defineSandbox(() => environment.open({ networkPolicy: { allow: PACKAGE_MIRRORS } }));
