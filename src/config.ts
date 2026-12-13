// The configuration files (decided behaviour 9; decision Q4): decoded before any agent call and before the
// records are initialised. Split from the Store (finding 27).

import { theRoleAndAgent } from "./agents.ts";
import { Effect, FileSystem, Path, type PlatformError, Result, Schema } from "effect";
import { pathOf, RECORDS_DIR } from "./artifacts.ts";
import { ConfigInvalid, FileSystemError } from "./errors.ts";
import * as S from "./schema.ts";
import type { Config } from "./schema.ts";

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const decodeConfigFile = Schema.decodeUnknownResult(S.PartialConfigFile, { onExcessProperty: "error" });

/** The content of one config file. Invalid JSON, a wrong type and an unknown key are ConfigInvalid. */
export const decodeConfigText = (file: string, text: string): Result.Result<Partial<Config>, ConfigInvalid> => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return Result.fail(new ConfigInvalid({ file, path: "", message: message(e) }));
  }
  const decoded = decodeConfigFile(json);
  if (Result.isFailure(decoded)) return Result.fail(new ConfigInvalid({ file, ...S.firstIssue(decoded.failure) }));
  return renamedKeys(file, decoded.success);
};

/**
 * Issue #276: a file's `codexTurnInputLimit`, the old name of `reviewTurnInputLimit`, read as the new key before the
 * sources are merged, so a later source's key, old or new, wins; a file naming both is ConfigInvalid.
 */
const renamedKeys = (file: string, read: typeof S.PartialConfigFile.Type): Result.Result<Partial<Config>, ConfigInvalid> => {
  const { codexTurnInputLimit, ...rest } = read;
  if (codexTurnInputLimit === undefined) return Result.succeed(rest);
  if (rest.reviewTurnInputLimit !== undefined)
    return Result.fail(new ConfigInvalid({ file, path: "codexTurnInputLimit", message: "codexTurnInputLimit is the old name of reviewTurnInputLimit; name one of them" }));
  return Result.succeed({ ...rest, reviewTurnInputLimit: codexTurnInputLimit });
};

/** Issue #276: a fallback reviewer only beside Codex; the two keys may come from two files, so the merged configuration is checked. */
const reviewersChecked = (sourced: SourcedConfig): Result.Result<SourcedConfig, ConfigInvalid> =>
  sourced.config.fallbackReviewer !== null && sourced.config.reviewer.agent !== "codex"
    ? Result.fail(new ConfigInvalid({ file: fileOf(sourced, "fallbackReviewer") ?? "", path: "fallbackReviewer", message: `a fallback reviewer takes over only when ${theRoleAndAgent("codex")} declines, so it may be named only where ${theRoleAndAgent("codex")} is the configured reviewer` }))
    : Result.succeed(sourced);

/** The configuration from its three sources, each later one replacing the keys it sets (decided behaviour 9). */
export const mergeConfig = (shared: Partial<Config>, own: Partial<Config>): Config => ({ ...S.defaultConfig, ...shared, ...own });

/** Issue #162: the source whose value of a key the merge keeps: the project's file, the shared file, or the defaults. */
export type ConfigOrigin = "own" | "shared" | "defaults";
export const originOf = (key: keyof Config, shared: Partial<Config>, own: Partial<Config>): ConfigOrigin =>
  key in own ? "own" : key in shared ? "shared" : "defaults";

/** Issue #162: the merged configuration with the file of each source, so a key's later decoding can name the file it came from. */
export type SourcedConfig = Readonly<{ config: Config; files: Readonly<Record<Exclude<ConfigOrigin, "defaults">, string>>; shared: Partial<Config>; own: Partial<Config> }>;

/** The file a key's value came from, or null where it is the default (issue #162). */
export const fileOf = (sourced: SourcedConfig, key: keyof Config): string | null => {
  const origin = originOf(key, sourced.shared, sourced.own);
  return origin === "defaults" ? null : sourced.files[origin];
};

/**
 * The configuration with its sources: the defaults, then the shared config file, then <project>/plan-review/config.json
 * (decided behaviour 9). Invalid JSON, a wrong type or an unknown key is ConfigInvalid (Q4).
 */
export const loadSourcedConfig = (project: string, sharedFile: string): Effect.Effect<SourcedConfig, ConfigInvalid | FileSystemError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const io = <A>(file: string, effect: Effect.Effect<A, PlatformError.PlatformError>): Effect.Effect<A, FileSystemError> =>
      Effect.mapError(effect, (e) => new FileSystemError({ operation: "read", path: file, message: e.message }));
    const read = (file: string): Effect.Effect<Partial<Config>, ConfigInvalid | FileSystemError> =>
      Effect.gen(function* () {
        if (!(yield* io(file, fs.exists(file)))) return {};
        const text = yield* io(file, fs.readFileString(file));
        return yield* Effect.fromResult(decodeConfigText(file, text));
      });
    const ownFile = path.join(path.resolve(project), RECORDS_DIR, pathOf({ kind: "config" }));
    const shared = yield* read(sharedFile);
    const own = yield* read(ownFile);
    return yield* Effect.fromResult(reviewersChecked({ config: mergeConfig(shared, own), files: { shared: sharedFile, own: ownFile }, shared, own }));
  });

/**
 * The configuration: the defaults, then the shared config file, then <project>/plan-review/config.json
 * (decided behaviour 9). Invalid JSON, a wrong type or an unknown key is ConfigInvalid (Q4).
 */
export const loadConfig = (project: string, sharedFile: string): Effect.Effect<Config, ConfigInvalid | FileSystemError, FileSystem.FileSystem | Path.Path> =>
  Effect.map(loadSourcedConfig(project, sharedFile), (sourced) => sourced.config);
