/**
 * Purpose: Experimental features an operator can switch on with an environment variable.
 * Responsibilities: Name each experiment's variable, read them from the environment (only "true" turns one on), and
 *                   provide the result to the app under the EXPERIMENTS token.
 * Public APIs: Experiments, NO_EXPERIMENTS, EXPERIMENTS, EXPERIMENTS_ENV, readExperiments
 * Dependencies: ../errors/app-errors
 * Notes: Experiments are off by default and may change or disappear between releases. They only change what the
 *        interface offers; they never loosen a permission check. docs/environment-variables.md lists them.
 */
import { InvalidEnvironmentError } from "../errors/app-errors.js";

export interface Experiments {
  /** The Graph view of Settings → Users & Groups → Groups. */
  readonly groupGraph: boolean;
}

export const NO_EXPERIMENTS: Experiments = Object.freeze({ groupGraph: false });

/** Injection token for the instance's Experiments. */
export const EXPERIMENTS = Symbol("EXPERIMENTS");

export const EXPERIMENTS_ENV = {
  groupGraph: "CALOMIR_EXPERIMENTAL_GROUP_GRAPH",
} as const;

export function readExperiments(environment: NodeJS.ProcessEnv): Experiments {
  return { groupGraph: readSwitch(environment, EXPERIMENTS_ENV.groupGraph) };
}

/** Unset or empty is off; anything other than "true" or "false" stops startup rather than guessing. */
function readSwitch(environment: NodeJS.ProcessEnv, name: string): boolean {
  const value = environment[name]?.trim();
  if (value === undefined || value === "" || value === "false") {
    return false;
  }
  if (value === "true") {
    return true;
  }
  throw new InvalidEnvironmentError(`Invalid environment variable: ${name} must be "true" or "false".`);
}
