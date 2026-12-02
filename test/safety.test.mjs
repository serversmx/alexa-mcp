// Offline checks for the review fixes: write confirmation, group guard,
// history budget/noise filter and shared init(). Run: npm test
import assert from 'node:assert/strict';
import { AlexaClient } from '../src/alexa-client.js';
import { assertNotInGroup, isEnablement } from '../src/devices.js';
import { collectHistory, isMeaningful } from '../src/voice-history.js';

function ready(alexa) {
  const c = new AlexaClient();
  c.initialized = true;
  c.confirmDelayMs = 1;
  c._enrichCookie = () => {};
  Object.assign(c.alexa, alexa);
  return c;
}
const routine = { automationId: 'R1', name: 'Bedtime' };

// 1. A DELETE that "succeeds" but leaves the routine listed is reported as an error.
{
  const c = ready({ httpsGet: (path, cb) => cb(null, { message: 'Forbidden' }) });
  c.getRoutines = async () => [routine];
  await assert.rejects(c.deleteRoutine('R1', 'Bedtime'), /still listed/);
}

// 2. A DELETE confirmed by a fresh read returns the deleted routine.
{
  let deleted = false;
  const c = ready({ httpsGet: (path, cb) => { deleted = true; cb(null, { success: true }); } });
  c.getRoutines = async () => (deleted ? [] : [routine]);
  assert.equal((await c.deleteRoutine('R1', 'Bedtime')).automationId, 'R1');
}

// 3. Enable/disable is only reported once the device shows the new state.
{
  const dev = { friendlyName: 'Plug', enablement: 'ENABLED', legacyAppliance: { applianceId: 'P1' } };
  const c = ready({ setEnablementForSmarthomeDevice: (id, en, cb) => cb(null, { code: 'Denied' }) });
  c.getSmarthomeDevices = async () => [dev];
  await assert.rejects(c.setDeviceEnabled('P1', 'Plug', false), /not disabled yet/);
}
assert.equal(isEnablement('DISABLED', false), true);
assert.equal(isEnablement('ENABLED', false), false);

// 4. A group whose member list can't be read blocks the delete (fail closed).
assert.throws(
  () => assertNotInGroup({ applianceGroups: [{ name: 'Room', applianceIds: { x: 'D' } }] },
    { legacyAppliance: { applianceId: 'D' } }, 'Lamp'),
  /Could not read the members/
);
assert.doesNotThrow(() =>
  assertNotInGroup({ applianceGroups: [{ name: 'Room', applianceIds: [] }] },
    { legacyAppliance: { applianceId: 'D' } }, 'Lamp'));

// 5. History stops at the request budget and says so.
{
  let calls = 0;
  const full = async (s, e) => { calls++; return Array.from({ length: 10 }, (_, i) => ({ timestamp: s + ((e - s) * i) / 10, serialNumber: 'S' + i })); };
  const r = await collectHistory(full, [[0, 86_400_000]], { maxRequests: 25 });
  assert.equal(calls, 25);
  assert.equal(r.budgetExhausted, true);
  assert.ok(r.truncated.length > 0);
}

// 6. Wake-word-only / empty utterances are dropped after paging.
assert.equal(isMeaningful({ said: 'Alexa' }), false);
assert.equal(isMeaningful({ said: '' }), false);
assert.equal(isMeaningful({ said: 'turn on the lights' }), true);

// 7. Concurrent first calls share one init().
{
  const c = new AlexaClient();
  let inits = 0;
  c._loadAuth = () => ({ cookie: 'FAKE' });
  c.alexa = { on() {}, init(opts, cb) { inits++; setTimeout(() => cb(null), 5); } };
  await Promise.all([c.init(), c.init(), c.init()]);
  assert.equal(inits, 1);
}
