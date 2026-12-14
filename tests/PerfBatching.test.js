import * as AfflictionStore from '../scripts/stores/AfflictionStore.js';
import { AfflictionTimerService } from '../scripts/services/AfflictionTimerService.js';
import { deleteActorItems, isActiveGM, watchChatMessage } from '../scripts/utils.js';

const MODULE_ID = 'pf2e-afflictioner';

function flagDoc(afflictions) {
  const flags = { afflictions };
  return {
    getFlag: jest.fn((_scope, key) => flags[key]),
    setFlag: jest.fn(async (_scope, key, value) => { flags[key] = value; }),
  };
}

describe('affliction flag writes', () => {
  afterEach(() => jest.restoreAllMocks());

  test('an update that changes nothing does not write the flag', async () => {
    const doc = flagDoc({ a1: { id: 'a1', onsetRemaining: 12 } });
    const token = { document: doc };

    await AfflictionStore.updateAffliction(token, 'a1', { onsetRemaining: 12 });
    expect(doc.setFlag).not.toHaveBeenCalled();

    await AfflictionStore.updateAffliction(token, 'a1', { onsetRemaining: 6 });
    expect(doc.setFlag).toHaveBeenCalledTimes(1);
  });

  test('updateAfflictions applies several afflictions in one write', async () => {
    const doc = flagDoc({ a1: { id: 'a1', x: 1 }, a2: { id: 'a2', x: 1 }, a3: { id: 'a3', x: 1 } });
    await AfflictionStore.updateAfflictions({ document: doc }, { a1: { x: 2 }, a2: { x: 3 }, missing: { x: 9 } });

    expect(doc.setFlag).toHaveBeenCalledTimes(1);
    const written = doc.setFlag.mock.calls[0][2];
    expect(written.a1.x).toBe(2);
    expect(written.a2.x).toBe(3);
    expect(written.a3.x).toBe(1);
    expect(written.missing).toBeUndefined();
  });

  test('a combat round advances every max-duration affliction on a token with one write', async () => {
    const afflictions = {};
    for (let index = 0; index < 5; index += 1) {
      afflictions[`a${index}`] = { id: `a${index}`, name: `A${index}`, maxDuration: { value: 10, unit: 'minutes' }, maxDurationElapsed: 0 };
    }
    const doc = flagDoc(afflictions);

    await AfflictionTimerService.checkDurations({ document: doc, name: 'T' }, { round: 2 });

    expect(doc.setFlag).toHaveBeenCalledTimes(1);
    const written = doc.setFlag.mock.calls[0][2];
    for (const affliction of Object.values(written)) expect(affliction.maxDurationElapsed).toBe(6);
  });
});

describe('active GM gating', () => {
  const previousUser = game.user;
  const previousUsers = game.users;
  afterEach(() => {
    game.user = previousUser;
    game.users = previousUsers;
  });

  test('only the active GM is the active GM', () => {
    game.users = { activeGM: { id: 'gm-1' } };
    game.user = { id: 'gm-2', isGM: true };
    expect(isActiveGM()).toBe(false);
    game.user = { id: 'gm-1', isGM: true };
    expect(isActiveGM()).toBe(true);
    game.user = { id: 'p-1', isGM: false };
    expect(isActiveGM()).toBe(false);
  });

  test('a second GM does not advance timers on a new round', async () => {
    jest.resetModules();
    const { AfflictionService } = await import('../scripts/services/AfflictionService.js');
    const { onCombatUpdate } = await import('../scripts/hooks/combat.js');
    const onset = jest.spyOn(AfflictionService, 'updateOnsetTimers').mockResolvedValue();
    jest.spyOn(AfflictionService, 'checkDurations').mockResolvedValue();
    jest.spyOn(AfflictionService, 'checkEffectIntervals').mockResolvedValue();
    const token = { id: 't1', document: {} };
    global.canvas = { tokens: { get: () => token } };
    const combat = { combatants: [{ tokenId: 't1' }] };

    game.users = { activeGM: { id: 'gm-1' } };
    game.user = { id: 'gm-2', isGM: true };
    await onCombatUpdate(combat, { round: 2 });
    expect(onset).not.toHaveBeenCalled();

    game.user = { id: 'gm-1', isGM: true };
    await onCombatUpdate(combat, { round: 2 });
    expect(onset).toHaveBeenCalledTimes(1);
  });

  test('two tokens of one linked actor advance its afflictions once per round', async () => {
    jest.resetModules();
    const { AfflictionService } = await import('../scripts/services/AfflictionService.js');
    const { onCombatUpdate } = await import('../scripts/hooks/combat.js');
    const onset = jest.spyOn(AfflictionService, 'updateOnsetTimers').mockResolvedValue();
    jest.spyOn(AfflictionService, 'checkDurations').mockResolvedValue();
    jest.spyOn(AfflictionService, 'checkEffectIntervals').mockResolvedValue();
    const actor = { id: 'hero' };
    const tokens = {
      t1: { id: 't1', actor, document: { actorLink: true } },
      t2: { id: 't2', actor, document: { actorLink: true } },
      t3: { id: 't3', actor: { id: 'goblin' }, document: { actorLink: false } },
    };
    global.canvas = { tokens: { get: id => tokens[id] } };
    game.users = [];
    game.user = { id: 'gm-1', isGM: true };

    await onCombatUpdate({ combatants: [{ tokenId: 't1' }, { tokenId: 't2' }, { tokenId: 't3' }] }, { round: 3 });
    expect(onset).toHaveBeenCalledTimes(2);
  });
});

describe('batched item deletes', () => {
  test('several items on one actor go out as one delete request', async () => {
    const actor = { items: { has: () => true }, deleteEmbeddedDocuments: jest.fn(async () => []) };
    const items = [{ id: 'e1', delete: jest.fn() }, { id: 'e2', delete: jest.fn() }, { id: 'e1', delete: jest.fn() }];

    await deleteActorItems(actor, items);

    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['e1', 'e2']);
    for (const item of items) expect(item.delete).not.toHaveBeenCalled();
  });

  test('no items, no request', async () => {
    const actor = { deleteEmbeddedDocuments: jest.fn() };
    await deleteActorItems(actor, []);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe('watchChatMessage', () => {
  let handlers;
  beforeEach(() => {
    jest.useFakeTimers();
    handlers = new Map();
    let nextId = 1;
    global.Hooks = {
      on: jest.fn((_name, fn) => { const id = nextId++; handlers.set(id, fn); return id; }),
      off: jest.fn((_name, id) => handlers.delete(id)),
    };
  });
  afterEach(() => jest.useRealTimers());

  test('ignores unrelated messages, then unregisters after the match', () => {
    const onMatch = jest.fn();
    watchChatMessage(message => message.mine, onMatch);
    const [fire] = handlers.values();

    fire({ mine: false });
    expect(onMatch).not.toHaveBeenCalled();
    expect(handlers.size).toBe(1);

    fire({ mine: true });
    expect(onMatch).toHaveBeenCalledTimes(1);
    expect(handlers.size).toBe(0);
  });

  test('a cancelled roll does not leave the listener behind', () => {
    watchChatMessage(() => true, jest.fn(), { timeoutMs: 1000 });
    expect(handlers.size).toBe(1);
    jest.advanceTimersByTime(1000);
    expect(handlers.size).toBe(0);
  });
});

describe('chat card origin lookups', () => {
  test('a message with nothing to inject resolves its origin item only once across re-renders', async () => {
    jest.resetModules();
    global.Hooks = { on: jest.fn(), once: jest.fn() };
    const item = { name: 'Longsword', system: { traits: { value: ['versatile-p'] }, slug: 'longsword' }, update() {} };
    global.fromUuidSync = jest.fn(() => item);
    global.fromUuid = jest.fn(async () => item);
    game.actors = { get: () => null };
    game.user = { id: 'gm-1', isGM: true };
    const { onRenderChatMessage } = await import('../scripts/handlers/chatButtons.js');
    const message = {
      id: 'm1',
      speaker: {},
      flags: { pf2e: { origin: { uuid: 'Actor.a.Item.i' } } },
      getFlag: () => null,
    };

    const render = async () => {
      const root = document.createElement('div');
      onRenderChatMessage(message, root);
      await new Promise(resolve => setTimeout(resolve, 0));
    };

    await render();
    const lookupsAfterFirstRender = fromUuidSync.mock.calls.length;
    for (let index = 0; index < 4; index += 1) await render();

    // World item: resolved synchronously, and re-renders do no further lookups.
    expect(fromUuid).not.toHaveBeenCalled();
    expect(fromUuidSync.mock.calls.length).toBe(lookupsAfterFirstRender);
  });
});
