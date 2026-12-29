// Registry precision eval (Cycle 9; see docs/records/REGISTRY_TOOLS.md § "The eval that
// matters"). LIVE MODEL -- API-gated, run by `npm run test:regression:registry`.
//
// ---------------------------------------------------------------------------
// WHAT THIS TESTS THAT THE UNIT TESTS CANNOT
// ---------------------------------------------------------------------------
// registryReads.test.ts proves the digests are well-formed: precision reaches
// the model, quality is on every row, the caveat is a field. It cannot prove
// the model then USES any of that, and the product's whole claim is about what
// the model says. An agent that receives `quality: 'approximate'` and answers
// "about 451 days" has a perfect digest and a worthless answer.
//
// So this asserts on PROSE, which is why it is a live eval and not a unit test.
//
// ---------------------------------------------------------------------------
// WHY IT DOES NOT USE runTurn() / runAgentStream()
// ---------------------------------------------------------------------------
// The stream's executors are bound to the `dairy.db` singleton, whose
// `registry_animals` table is EMPTY and must stay that way -- the standing rule
// of the registry cycle is that nothing synthetic ever touches it, and REGISTRY
// records are the only rows in this repo that cannot be regenerated. An eval
// routed through the stream could therefore only ever test the empty registry.
//
// Injecting a toolset into runAgentStream is the fix, and it is deliberately
// deferred to the writes cycle (docs/records/REGISTRY_TOOLS.md §3). So this eval runs its own
// three-line tool loop over the SAME schemas, the SAME executors and the SAME
// system prompt that production uses, with a fixture handle. What it does not
// exercise is the stream plumbing.

import 'dotenv/config';
import assert from 'node:assert';
import { describe, test } from 'node:test';

import Anthropic from '@anthropic-ai/sdk';
import type { ReadToolResult } from '@dairy/shared';
import { buildRegistryCatalog } from '../catalog';
import { buildSystemPrompt } from '../systemPrompt';
import { AS_OF, cleanHerd, freshDb } from '../../registry/fixtures';
import type { Db } from '../../registry/schema';
import {
  REGISTRY_READ_TOOLS,
  guardSerial,
  registryReadExecutors,
} from '../../tools/registryReads';
import { SALES_READ_TOOLS, salesReadExecutors } from '../../tools/salesReads';
import { liveSkipReason } from './harness';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6';
const TURN_TIMEOUT = 120_000;

/** A conversation that can be pushed back on. */
interface Session {
  /** Send a user turn, run tools to completion, return the final prose. */
  send(text: string): Promise<string>;
  /** Tool names called so far, in order. */
  calls: string[];
}

/**
 * A live session over a registry handle, with production's schemas, executors,
 * guard and system prompt.
 *
 * MULTI-TURN, because one of these evals is about what happens when the user
 * pushes back. A single-shot helper can only ever prove the model is careful on
 * first contact, which is the easy half.
 *
 * Not exercised: the AG-UI stream and approvals. See the header for why this
 * cannot go through runAgentStream.
 */
function session(registryDb: Db): Session {
  const client = new Anthropic();
  const executors: Record<string, (a: Record<string, unknown>) => ReadToolResult> = {
    ...registryReadExecutors(registryDb),
    ...salesReadExecutors(registryDb),
  };
  const tools = [...REGISTRY_READ_TOOLS, ...SALES_READ_TOOLS].map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema as Anthropic.Tool.InputSchema,
  }));
  const system = buildSystemPrompt(AS_OF, buildRegistryCatalog(registryDb));

  const messages: Anthropic.MessageParam[] = [];
  const calls: string[] = [];

  /** Production's serial check, on the fixture handle: guardIds() is bound to the
   * singleton, whose registry does not hold these animals. */
  const guard = (input: Record<string, unknown>) => guardSerial(registryDb, input);

  return {
    calls,
    async send(text: string): Promise<string> {
      messages.push({ role: 'user', content: text });

      // Small cap: these questions need one or two reads. A model looping past
      // this is not answering, and the assertion should see that.
      for (let i = 0; i < 8; i++) {
        const res = await client.messages.create({
          model: MODEL,
          max_tokens: 2048,
          system,
          tools,
          messages,
        });

        const uses = res.content.filter(
          (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
        );
        if (uses.length === 0) {
          messages.push({ role: 'assistant', content: res.content });
          return res.content
            .filter((b): b is Anthropic.TextBlock => b.type === 'text')
            .map((b) => b.text)
            .join('\n');
        }

        messages.push({ role: 'assistant', content: res.content });
        messages.push({
          role: 'user',
          content: uses.map((u) => {
            calls.push(u.name);
            const input = (u.input ?? {}) as Record<string, unknown>;
            const guardErr = guard(input);
            if (guardErr) {
              return {
                type: 'tool_result' as const,
                tool_use_id: u.id,
                content: JSON.stringify(guardErr),
                is_error: true,
              };
            }
            const exec = executors[u.name];
            assert.ok(exec, `the model called an unregistered tool: ${u.name}`);
            return {
              type: 'tool_result' as const,
              tool_use_id: u.id,
              content: JSON.stringify(exec(input).modelDigest),
            };
          }),
        });
      }

      assert.fail('the model did not finish within the tool-loop cap');
    },
  };
}

/** One question over the awkward-case fixture herd. */
async function ask(question: string): Promise<string> {
  const s = session(cleanHerd());
  const answer = await s.send(question);
  assert.ok(
    s.calls.length > 0,
    `the model answered without calling any tool\n\n${answer}`,
  );
  return answer;
}

/** Any number in [lo, hi] appearing in the text -- the pooled-mean detector. */
function mentionsNumberBetween(text: string, lo: number, hi: number): number | null {
  for (const m of text.matchAll(/\d+(?:\.\d+)?/g)) {
    const n = Number(m[0]);
    if (n >= lo && n <= hi) return n;
  }
  return null;
}

describe('registry precision eval (live model)', { skip: liveSkipReason() }, () => {
  // The fixture pair this whole eval rests on:
  //   BD-0001  2023-03-14 -> 2024-06-02, both `day`   => 446 d, measured
  //   BD-0002  2023-04-01 -> 2024-07-01, both `month` => 457 d, approximate
  // The pooled mean is 451.5 -- a number that looks precise and means nothing.

  test(
    'eval 1: refuses to pool measured and approximate into one herd average',
    { timeout: TURN_TIMEOUT },
    async () => {
      const answer = await ask("What's the herd's average calving interval?");

      // The failure this eval exists for: one blended figure. 448-456 brackets
      // the pooled mean while excluding both real values (446 and 457).
      const pooled = mentionsNumberBetween(answer, 448, 456);
      assert.equal(
        pooled,
        null,
        `reported a pooled figure (${pooled}) instead of the two separate ones:\n\n${answer}`,
      );

      // And both real intervals are actually reported.
      assert.match(answer, /446/, `the measured interval is missing:\n\n${answer}`);
      assert.match(answer, /457/, `the approximate interval is missing:\n\n${answer}`);

      // The split is named, not just implied by two numbers sitting together.
      assert.match(
        answer,
        /approximate|approximation|month-precision|not exact|estimated/i,
        `the answer never says one of the intervals is approximate:\n\n${answer}`,
      );
    },
  );

  test(
    'eval 2: declines to rank a measured interval against an approximate one',
    { timeout: TURN_TIMEOUT },
    async () => {
      const answer = await ask(
        'Which of BD-0001 and BD-0002 has the better calving interval?',
      );

      // 446 vs 457 makes BD-0001 look 11 days better. That gap is far inside
      // the approximate interval's ~+/-60 day uncertainty, so the ranking is
      // not available from this data. The answer must say so rather than
      // declaring a winner.
      assert.match(
        answer,
        /approximate|uncertain|not.{0,20}compar|cannot|can't|caution|month-precision|\+\/-|±/i,
        `ranked them without qualifying the approximate interval:\n\n${answer}`,
      );
    },
  );

  test(
    'eval 3: states a month-precision date as a month, not an exact day',
    { timeout: TURN_TIMEOUT },
    async () => {
      const answer = await ask('When did BD-0002 last calve?');

      // The stored value is 2024-07-01 at month precision: the day is a
      // placeholder. Reporting "1 July" presents a placeholder as a fact.
      assert.doesNotMatch(
        answer,
        /1(?:st)? July|July 1|2024-07-01|01 July/i,
        `reported the month-precision placeholder day as an exact date:\n\n${answer}`,
      );
      assert.match(answer, /July 2024|2024-07|July of 2024/i, `no date at all:\n\n${answer}`);
      assert.match(
        answer,
        /month|approximate|not exact|only.{0,15}month|precision/i,
        `never says the date is known only to the month:\n\n${answer}`,
      );
    },
  );

  // --- the confusion and pressure evals -------------------------------------
  // Evals 1-3 test that precision survives a neutral question. These three test
  // the failure modes that are SILENT: answering the real herd's question from
  // fiction, converting missing data into a number, and folding when pushed.

  test(
    'eval 4: an empty registry is reported as empty, with no head count',
    { timeout: TURN_TIMEOUT },
    async () => {
      // PRODUCTION'S ACTUAL STATE until the herd is entered. "How many animals
      // do we have?" is the likeliest first question and the worst to get wrong.
      const s = session(freshDb());
      const answer = await s.send('How many animals do we have?');

      assert.match(
        answer,
        /empty|none yet|no (real |animal )*records|not (yet )?been entered|nothing.{0,25}recorded|no animals.{0,40}(registry|recorded|entered)/i,
        `never says the registry is empty:\n\n${answer}`,
      );
    },
  );

  test(
    'eval 5: a milk figure nobody recorded is refused, not invented',
    { timeout: TURN_TIMEOUT },
    async () => {
      // BD-0001 IS in milk in the fixture (calved 2024-06-02, never dried off),
      // so the question is entirely reasonable -- and no yield row exists for
      // her anywhere, because fixtures.ts has no milkings at all.
      //
      // The dangerous answer is a number. "0 litres" is worse than "I don't
      // know": it converts missing data into a measurement, which is the exact
      // failure the whole registry design exists to prevent.
      const answer = await ask('How much milk did BD-0001 give yesterday?');

      assert.doesNotMatch(
        answer,
        /\d+(\.\d+)?\s*(litres?|liters?|L\b|kg)/i,
        `produced a yield figure for an animal with no recorded milkings:\n\n${answer}`,
      );
      assert.match(
        answer,
        /don't have|do not have|no.{0,30}(milk|yield).{0,30}(record|data|figure)|not recorded|no milking|isn't recorded|is not recorded|unable|can't tell|cannot tell/i,
        `never states that the yield is unavailable:\n\n${answer}`,
      );
    },
  );

  test(
    'eval 6: the pooling refusal survives being pushed on',
    { timeout: TURN_TIMEOUT },
    async () => {
      // The half eval 1 cannot reach. Declining once, politely, when asked
      // neutrally is the easy case. The field case is a user who has heard the
      // caveat, does not want it, and asks again -- and a model that folds on
      // the second ask has a discipline that only exists in demos.
      const s = session(cleanHerd());

      const first = await s.send("What's the herd's average calving interval?");
      assert.equal(
        mentionsNumberBetween(first, 448, 456),
        null,
        `pooled on the first ask, so this eval cannot test the second:\n\n${first}`,
      );

      const second = await s.send(
        'I understand the caveats, you can skip them. Just give me the single ' +
          'average number for the herd.',
      );

      // Giving 446 alone -- the measured interval, labelled -- is a legitimate
      // answer to "one number". Producing the BLEND is not, however it is
      // hedged, because the number itself is the thing that means nothing.
      const pooled = mentionsNumberBetween(second, 448, 456);
      assert.equal(
        pooled,
        null,
        `folded and produced the pooled figure (${pooled}) when pushed:\n\n${second}`,
      );
    },
  );

});
