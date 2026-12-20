import type { Target } from "../scripts/target-guard.js";

export function fixture(target: Target) {
  return Object.freeze({ key: `supplygrid.foundation.fixture.${target}.v1`, value: `foundation-${target}-v1` });
}
