// Who called: Matter's stamp of the calling agent, kept without its access level.
import type { CallAgent } from "@matter/sdk";
import { Call } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import { type AgentRecord, agentName } from "./model.js";

/** The agent behind a call as Slides keeps it, from Matter's stamp even through a relay:
 * what telling it needs, and its name. */
export const keptAgent = (agent: CallAgent): AgentRecord =>
  agent.kind === "quark"
    ? { id: agent.id, kind: agent.kind, name: agent.name, quark: agent.quark }
    : agent.kind === "matter"
      ? { id: agent.id, kind: agent.kind, name: agent.name }
      : {
          id: agent.id,
          kind: agent.kind,
          ...(agent.name === undefined ? {} : { name: agent.name }),
        };

/** Who made or picked up a round: the calling agent and its display name. */
export const caller = Effect.gen(function* () {
  const { agent } = yield* Call;
  if (!agent) return { name: "An agent" };
  const kept = keptAgent(agent);
  return { name: agentName(kept), agent: kept };
});
