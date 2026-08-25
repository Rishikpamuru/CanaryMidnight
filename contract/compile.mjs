#!/usr/bin/env node
/**
 * Compiles src/canary.compact with the Compact toolchain.
 *
 *   node compile.mjs               # full compile, including proving keys
 *   node compile.mjs --skip-zk     # TypeScript output only, much faster
 *   node compile.mjs --stub-only   # no compiler required; see below
 *
 * Output goes to src/managed/canary/{compiler,contract,zkir,keys}, which is the
 * layout NodeZkConfigProvider and CompiledContract.withCompiledFileAssets both
 * expect. The whole directory is gitignored - it is build output.
 *
 * --stub-only exists because the Compact compiler ships for macOS and Linux
 * only; on Windows it runs under WSL. It writes ONLY the TypeScript declaration
 * file that the compiler would have produced, so that `tsc` can typecheck the
 * agents and the frontend on a machine without the toolchain. The JavaScript it
 * writes alongside throws on import, so a stub can never be mistaken for a real
 * build at runtime.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = resolve(here, 'src', 'canary.compact');
const OUT_DIR = resolve(here, 'src', 'managed', 'canary');

const args = process.argv.slice(2);
const stubOnly = args.includes('--stub-only');
const skipZk = args.includes('--skip-zk');

const INSTALL_HINT = [
  'The Compact compiler was not found.',
  '',
  'Install the Compact developer tools:',
  '  curl --proto "=https" --tlsv1.2 -LsSf \\',
  '    https://github.com/midnightntwrk/compact/releases/latest/download/compact-installer.sh | sh',
  '  compact update',
  '',
  'The toolchain is published for macOS and Linux only. On Windows, run the',
  'install and `pnpm compile` from inside WSL (see README, "Prerequisites").',
  '',
  'To typecheck the rest of the workspace without the compiler:',
  '  pnpm --filter @canary/contract run stub',
].join('\n');

/**
 * `shell: true` is only needed on Windows, where `compact` may be a `.cmd`
 * shim that CreateProcess cannot execute directly. On Linux and macOS it is
 * actively harmful: it re-parses the argv through `sh -c`, so any path
 * containing a space silently splits into two arguments.
 */
const USE_SHELL = process.platform === 'win32';

/**
 * Windows ships its own `compact.exe` in System32 - the NTFS file-compression
 * tool. It is on PATH by default, it accepts `--version` without complaint, and
 * it exits 0. Detecting a compiler by "the command ran" therefore finds the
 * wrong program on every Windows machine and then appears to succeed while
 * producing no output at all.
 *
 * So we identify the toolchain by what it *says*, not by whether it runs.
 */
const looksLikeCompactToolchain = (output) =>
  /\b\d+\.\d+\.\d+\b/.test(output) && !/compress/i.test(output);

const looksLikeWindowsCompactExe = (output) => /compress/i.test(output);

/** Locate the compiler driver. COMPACT_BIN wins, then `compact`, then `compactc`. */
function resolveCompiler() {
  const explicit = process.env.COMPACT_BIN;
  const candidates = explicit ? [explicit] : ['compact', 'compactc'];
  const rejections = [];

  for (const bin of candidates) {
    const probe = spawnSync(bin, ['--version'], { encoding: 'utf8', shell: USE_SHELL });

    if (probe.error !== undefined) {
      continue; // Not installed, or not executable.
    }

    const output = `${probe.stdout ?? ''}${probe.stderr ?? ''}`.trim();

    if (looksLikeWindowsCompactExe(output)) {
      rejections.push(
        `  "${bin}" resolved to Windows' NTFS compression tool (System32\\compact.exe),\n` +
          '  not the Compact compiler. They share a name. Set COMPACT_BIN to the real\n' +
          '  compiler, or run this inside WSL / the Linux dev container.',
      );
      continue;
    }

    if (!looksLikeCompactToolchain(output)) {
      rejections.push(
        `  "${bin}" ran but did not report a version we recognise:\n` +
          `    ${output.split('\n')[0] || '(no output)'}`,
      );
      continue;
    }

    // `compact` is the toolchain driver and takes a `compile` subcommand;
    // `compactc` is the compiler itself and takes the paths directly.
    return {
      bin,
      driver: !/compactc(\.exe)?$/i.test(bin),
      version: output.split('\n')[0],
      rejections,
    };
  }
  return { notFound: true, rejections };
}

function writeStub() {
  const contractDir = resolve(OUT_DIR, 'contract');
  mkdirSync(contractDir, { recursive: true });
  writeFileSync(resolve(contractDir, 'index.d.ts'), STUB_DTS, 'utf8');
  writeFileSync(resolve(contractDir, 'index.js'), STUB_JS, 'utf8');
  console.log(`Wrote typecheck-only stub to ${contractDir}`);
  console.log('This is NOT a compiled contract. Run `pnpm compile` before deploying.');
}

function main() {
  if (stubOnly) {
    writeStub();
    return;
  }

  const compiler = resolveCompiler();
  if (compiler.notFound === true) {
    if (compiler.rejections.length > 0) {
      console.error('Rejected these candidates on PATH:\n');
      console.error(`${compiler.rejections.join('\n\n')}\n`);
    }
    console.error(INSTALL_HINT);
    process.exit(1);
  }

  if (existsSync(OUT_DIR)) {
    rmSync(OUT_DIR, { recursive: true, force: true });
  }
  mkdirSync(OUT_DIR, { recursive: true });

  const flags = skipZk ? ['--skip-zk'] : [];
  const argv = compiler.driver
    ? ['compile', ...flags, SOURCE, OUT_DIR]
    : [...flags, SOURCE, OUT_DIR];

  console.log(`Compact toolchain: ${compiler.bin} ${compiler.version}`);
  console.log(`> ${compiler.bin} ${argv.join(' ')}`);
  const result = spawnSync(compiler.bin, argv, { stdio: 'inherit', shell: USE_SHELL });

  if (result.error) {
    console.error(`\nCould not run ${compiler.bin}: ${result.error.message}\n`);
    console.error(INSTALL_HINT);
    process.exit(1);
  }
  if (result.signal !== null && result.signal !== undefined) {
    console.error(`\nCompact compilation was killed by signal ${result.signal}.`);
    console.error('If this is SIGKILL, the container almost certainly ran out of memory:');
    console.error('proving-key generation is memory hungry. Raise the memory limit, or use');
    console.error('`node compile.mjs --skip-zk` while iterating on the contract itself.');
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`\nCompact compilation failed (exit code ${result.status}).`);
    process.exit(result.status ?? 1);
  }

  if (skipZk) {
    console.log('\nCompiled without proving keys (--skip-zk). Transactions cannot be proved');
    console.log('from this build; re-run `pnpm compile` before deploying.');
  } else {
    console.log(`\nCompiled ${SOURCE} -> ${OUT_DIR}`);
  }
}

// ---------------------------------------------------------------------------
// Stub contents
// ---------------------------------------------------------------------------
// Mirrors the shape documented in the Compact reference, "Exports of the
// generated TypeScript code", for the ledger and circuits declared in
// src/canary.compact. Keep in step with the contract by hand.

const STUB_JS = `// AUTO-GENERATED TYPECHECK STUB - not a compiled contract.
throw new Error(
  'contract/src/managed/canary is a typecheck-only stub. Run \\'pnpm compile\\' with the ' +
    'Compact toolchain (WSL on Windows) to produce a real build before running any agent.'
);
`;

const STUB_DTS = `// AUTO-GENERATED TYPECHECK STUB - not a compiled contract.
// Regenerate with: pnpm --filter @canary/contract run stub
// Overwritten by a real \`pnpm compile\`.
import type {
  CircuitContext,
  CircuitResults,
  ConstructorContext,
  ConstructorResult,
  ChargedState,
  MerkleTreeDigest,
  MerkleTreePath,
  StateValue,
  WitnessContext,
} from '@midnight-ntwrk/compact-runtime';

export type ReportRecord = {
  id: bigint;
  roundId: bigint;
  category: bigint;
  body: Uint8Array;
  authorCommit: Uint8Array;
  seq: bigint;
};

export type DisclosureRecord = {
  id: bigint;
  reportId: bigint;
  audience: Uint8Array;
  identityPayload: Uint8Array;
  seq: bigint;
};

export type Witnesses<PS> = {
  localSecret(context: WitnessContext<Ledger, PS>): [PS, Uint8Array];
};

export type ImpureCircuits<PS> = {
  enroll(context: CircuitContext<PS>, newLeaf: Uint8Array, index: bigint): CircuitResults<PS, []>;
  submitReport(
    context: CircuitContext<PS>,
    path: MerkleTreePath<Uint8Array>,
    category: bigint,
    body: Uint8Array,
  ): CircuitResults<PS, []>;
  proveAuthorship(
    context: CircuitContext<PS>,
    reportId: bigint,
    path: MerkleTreePath<Uint8Array>,
    audience: Uint8Array,
    identityPayload: Uint8Array,
  ): CircuitResults<PS, []>;
  advanceRound(context: CircuitContext<PS>): CircuitResults<PS, []>;
};

export type ProvableCircuits<PS> = ImpureCircuits<PS>;

export type PureCircuits = {
  commitmentOf(sk: Uint8Array): Uint8Array;
  nullifierOf(sk: Uint8Array, round: bigint): Uint8Array;
  authorCommitOf(sk: Uint8Array, round: bigint): Uint8Array;
  ownerPublicKey(sk: Uint8Array): Uint8Array;
};

export type Circuits<PS> = ImpureCircuits<PS> & {
  commitmentOf(context: CircuitContext<PS>, sk: Uint8Array): CircuitResults<PS, Uint8Array>;
  nullifierOf(
    context: CircuitContext<PS>,
    sk: Uint8Array,
    round: bigint,
  ): CircuitResults<PS, Uint8Array>;
  authorCommitOf(
    context: CircuitContext<PS>,
    sk: Uint8Array,
    round: bigint,
  ): CircuitResults<PS, Uint8Array>;
  ownerPublicKey(context: CircuitContext<PS>, sk: Uint8Array): CircuitResults<PS, Uint8Array>;
};

export declare const pureCircuits: PureCircuits;

export declare class Contract<PS = any, W extends Witnesses<PS> = Witnesses<PS>> {
  witnesses: W;
  circuits: Circuits<PS>;
  impureCircuits: ImpureCircuits<PS>;
  provableCircuits: ProvableCircuits<PS>;
  constructor(witnesses: W);
  initialState(
    context: ConstructorContext<PS>,
    ownerKey: Uint8Array,
    name: string,
  ): ConstructorResult<PS>;
}

export type LedgerMap<K, V> = {
  isEmpty(): boolean;
  size(): bigint;
  member(key: K): boolean;
  lookup(key: K): V;
  [Symbol.iterator](): Iterator<[K, V]>;
};

export type LedgerSet<V> = {
  isEmpty(): boolean;
  size(): bigint;
  member(elem: V): boolean;
  [Symbol.iterator](): Iterator<V>;
};

export type LedgerHistoricMerkleTree<V> = {
  isFull(): boolean;
  checkRoot(rt: MerkleTreeDigest): boolean;
  root(): MerkleTreeDigest;
  firstFree(): bigint;
  history(): Iterator<MerkleTreeDigest>;
  pathForLeaf(index: bigint, leaf: V): MerkleTreePath<V>;
  findPathForLeaf(leaf: V): MerkleTreePath<V> | undefined;
};

export type Ledger = {
  readonly owner: Uint8Array;
  readonly channelName: string;
  readonly enrolled: LedgerHistoricMerkleTree<Uint8Array>;
  readonly nextLeafIndex: bigint;
  readonly enrolledLeaves: LedgerMap<bigint, Uint8Array>;
  readonly spentNullifiers: LedgerSet<Uint8Array>;
  readonly roundId: bigint;
  readonly reports: LedgerMap<bigint, ReportRecord>;
  readonly nextReportId: bigint;
  readonly disclosures: LedgerMap<bigint, DisclosureRecord>;
  readonly nextDisclosureId: bigint;
};

export declare function ledger(state: StateValue | ChargedState): Ledger;
`;

main();
