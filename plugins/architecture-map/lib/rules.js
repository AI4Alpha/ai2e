// Scan boundaries shared by capture, analysis and diagrams: what is never read, what is parsed, and the size limits.

/** Hard limits of one generation. Exceeding a soft limit truncates (recorded in the result); none of them fails a run. */
export const LIMITS = Object.freeze({
  entries: 50000, // directory entries visited
  depth: 24, // directory nesting
  treeNodes: 1500, // nodes drawn in the directory tree
  sourceFiles: 4000, // source files parsed
  fileBytes: 512 * 1024, // larger source files are listed but not parsed
  totalBytes: 24 * 1024 * 1024, // source bytes read in one run
  classes: 400, // classes drawn in the class diagram
  members: 24, // members listed per class
  modules: 300, // modules drawn in the architecture diagram
  refs: 20, // source references kept per edge
});

/** Directory names never entered: VCS metadata, dependencies, caches, build output, virtual environments. */
const EXCLUDED_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', 'bower_components', '.pnpm-store', '.yarn', '.npm',
  '.cache', '.parcel-cache', '.turbo', '.next', '.nuxt', '.svelte-kit', '.angular', '.vite', '.eslintcache',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.nox', '.ipynb_checkpoints', '.hypothesis',
  '.venv', 'venv', 'env', '.env', '.conda', 'site-packages',
  'dist', 'build', 'out', 'output', 'coverage', '.nyc_output', 'target', 'test-results', 'playwright-report',
  '.idea', '.vscode', '.DS_Store', '.workbench', '.dsh', '.cordis', '.terraform', '.gradle', '.mlflow', 'mlruns',
]);

/** Secret-bearing file names: never read and never listed. */
const SECRET_FILE = /^(?:\.env(?:\..*)?|\.envrc|\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.htpasswd|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|known_hosts|authorized_keys|credentials?(?:\..*)?|secrets?(?:\..*)?|.*\.(?:pem|key|p8|p12|pfx|crt|cer|der|jks|keystore|kdbx|gpg|asc|ovpn))$/i;

/** Generated or minified files: listed in the tree, never parsed. */
const GENERATED_FILE = /(?:\.min\.[cm]?js|\.bundle\.js|\.map|\.d\.ts|\.d\.mts|\.d\.cts)$/i;

const JS_FILE = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/i;
const PY_FILE = /\.pyi?$/i;

/** Whether a directory entry name is skipped entirely (not read, not listed). */
export function excludedName(name, isDirectory) {
  if (typeof name !== 'string' || !name || name.includes('\0')) return true;
  if (isDirectory) return EXCLUDED_DIRS.has(name) || EXCLUDED_DIRS.has(name.toLowerCase());
  return name === '.DS_Store' || SECRET_FILE.test(name);
}

/** Third-party code kept in the repository: listed in the tree, never parsed (it is not this project's architecture). */
const VENDORED_DIR = /(?:^|\/)(?:vendor|vendors|third_party|third-party|thirdparty|external|externals)\//i;

/** Language of a file that is parsed for semantics, or null. */
export function sourceLanguage(path) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (GENERATED_FILE.test(name) || VENDORED_DIR.test(path)) return null;
  if (JS_FILE.test(name)) return /\.[cm]?tsx?$/i.test(name) ? 'ts' : 'js';
  if (PY_FILE.test(name)) return 'py';
  return null;
}

/** Package manifests: a directory holding one is a package boundary for the architecture diagram. */
export const MANIFESTS = new Set(['package.json', 'pyproject.toml', 'setup.py', 'setup.cfg', 'Cargo.toml', 'go.mod']);
