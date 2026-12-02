// Offline checks for AlexaClient.querySmarthomeDevices (APPLIANCE -> ENTITY retry). Run: npm test
import assert from 'node:assert/strict';
import { AlexaClient } from '../src/alexa-client.js';
import { summarizeDevices } from '../src/devices.js';

function clientWith(answer) {
  const c = new AlexaClient();
  c.initialized = true;
  const calls = [];
  c.alexa = {
    querySmarthomeDevices(reqs, cb) {
      calls.push(reqs.map((r) => `${r.entityType}:${r.entityId}`));
      answer(reqs, cb);
    },
  };
  return { c, calls };
}

// 1. Ids rejected as APPLIANCE are retried as ENTITY; stale errors are dropped.
{
  const { c, calls } = clientWith((reqs, cb) => {
    if (reqs[0].entityType === 'APPLIANCE') {
      cb(null, {
        deviceStates: [{ entity: { entityId: 'plug' } }],
        errors: [{ code: 'TargetApplianceNotFoundException', entity: { entityId: 'temp' } }],
      });
    } else {
      cb(null, { deviceStates: [{ entity: { entityId: 'temp' } }] });
    }
  });
  const r = await c.querySmarthomeDevices(['plug', 'temp']);
  assert.deepEqual(calls, [['APPLIANCE:plug', 'APPLIANCE:temp'], ['ENTITY:temp']]);
  assert.deepEqual(r.deviceStates.map((d) => d.entity.entityId), ['plug', 'temp']);
  assert.deepEqual(r.errors, []);
}

// 2. If the ENTITY retry fails, the APPLIANCE answer is still returned.
{
  const { c } = clientWith((reqs, cb) => {
    if (reqs[0].entityType === 'APPLIANCE') {
      cb(null, {
        deviceStates: [{ entity: { entityId: 'plug' } }],
        errors: [{ code: 'TargetApplianceNotFoundException', entity: { entityId: 'temp' } }],
      });
    } else {
      cb(new Error('network down'));
    }
  });
  const r = await c.querySmarthomeDevices(['plug', 'temp']);
  assert.deepEqual(r.deviceStates.map((d) => d.entity.entityId), ['plug']);
  assert.equal(r.errors.length, 1);
}

// 3. summarizeDevices tolerates entries without a friendly name.
assert.doesNotThrow(() =>
  summarizeDevices([
    { legacyAppliance: { applianceId: 'b' } },
    { legacyAppliance: { applianceId: 'c' } },
    { friendlyName: 'Lamp', legacyAppliance: { applianceId: 'a' } },
  ])
);
