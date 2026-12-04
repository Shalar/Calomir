/**
 * Purpose: Unit tests for experimental features switched on in the environment.
 * Responsibilities: Everything is off by default; only "true" turns an experiment on; any other value stops startup
 *                   with a message naming the variable, through readRuntimeSettings too.
 * Dependencies: vitest, src/config/experiments, src/config/runtime-settings
 */
import { describe, expect, it } from "vitest";
import { NO_EXPERIMENTS, readExperiments } from "../../src/config/experiments.js";
import { readRuntimeSettings } from "../../src/config/runtime-settings.js";
import { InvalidEnvironmentError } from "../../src/errors/app-errors.js";

describe("experiments", () => {
  it("are all off when nothing is set, a value is empty, or it says false", () => {
    expect(readExperiments({})).toEqual(NO_EXPERIMENTS);
    expect(readExperiments({ CALOMIR_EXPERIMENTAL_GROUP_GRAPH: " " })).toEqual(NO_EXPERIMENTS);
    expect(readExperiments({ CALOMIR_EXPERIMENTAL_GROUP_GRAPH: "false" })).toEqual(NO_EXPERIMENTS);
  });

  it("turns the group graph on with true", () => {
    expect(readExperiments({ CALOMIR_EXPERIMENTAL_GROUP_GRAPH: "true" })).toEqual({ groupGraph: true });
    expect(readRuntimeSettings({ CALOMIR_EXPERIMENTAL_GROUP_GRAPH: "true" }).experiments.groupGraph).toBe(true);
  });

  it("refuses any other value, naming the variable", () => {
    for (const value of ["1", "yes", "TRUE", "on"]) {
      expect(() => readExperiments({ CALOMIR_EXPERIMENTAL_GROUP_GRAPH: value })).toThrow(InvalidEnvironmentError);
      expect(() => readRuntimeSettings({ CALOMIR_EXPERIMENTAL_GROUP_GRAPH: value })).toThrow(/CALOMIR_EXPERIMENTAL_GROUP_GRAPH/);
    }
  });
});
