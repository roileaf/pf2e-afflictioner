import { DEGREE_OF_SUCCESS } from '../scripts/constants.js';

jest.mock('../scripts/services/VisualService.js', () => ({
  VisualService: {},
}));

import { SocketService } from '../scripts/services/SocketService.js';

describe('SocketService immediate save modifier notices', () => {
  beforeEach(() => {
    game.users = [{ id: 'gm-1', isGM: true }, { id: 'player-1', isGM: false }];
    game.i18n.localize = jest.fn((key) => key);
    game.i18n.format = jest.fn((key, data = {}) => `${key}: ${data.from} -> ${data.to}`);
    ChatMessage.create = jest.fn();
    ChatMessage.getSpeaker = jest.fn(() => ({ alias: 'Test Token' }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('posts a GM-only chat notice when immediate save handling applies incapacitation', async () => {
    const token = { name: 'Test Token' };
    const actor = { name: 'Test Actor' };
    const affliction = { name: 'Test Disease' };
    const degreeResult = {
      degree: DEGREE_OF_SUCCESS.SUCCESS,
      rawDegree: DEGREE_OF_SUCCESS.FAILURE,
      incapacitationApplied: true,
    };

    await SocketService.postImmediateSaveModifierNotice(token, actor, affliction, degreeResult, 'stage');

    expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
      whisper: ['gm-1'],
      content: expect.stringContaining('PF2E_AFFLICTIONER.SAVE_CONFIRMATION.INCAPACITATION_UPGRADED'),
    }));
  });

  test('does not post an immediate notice when incapacitation did not change the result', async () => {
    await SocketService.postImmediateSaveModifierNotice(null, { name: 'Test Actor' }, { name: 'Test Disease' }, {
      degree: DEGREE_OF_SUCCESS.FAILURE,
      rawDegree: DEGREE_OF_SUCCESS.FAILURE,
      incapacitationApplied: false,
    }, 'initial');

    expect(ChatMessage.create).not.toHaveBeenCalled();
  });

  test('posts a GM-only chat notice when immediate initial save applies Blowgun Poisoner', async () => {
    const token = { name: 'Test Token' };
    const actor = { name: 'Test Actor' };
    const affliction = { name: 'Test Poison', blowgunPoisonerCrit: true };

    await SocketService.postImmediateSaveModifierNotice(token, actor, affliction, {
      degree: DEGREE_OF_SUCCESS.SUCCESS,
      rawDegree: DEGREE_OF_SUCCESS.SUCCESS,
      incapacitationApplied: false,
    }, 'initial');

    expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
      whisper: ['gm-1'],
      content: expect.stringContaining('PF2E_AFFLICTIONER.FEATS.BLOWGUN_POISONER_APPLIED'),
    }));
  });

  test('posts a GM-only chat notice when immediate stage save applies Fast Recovery', async () => {
    const token = { name: 'Test Token' };
    const actor = {
      name: 'Test Actor',
      items: [{ type: 'feat', system: { slug: 'fast-recovery' } }],
    };
    const affliction = { name: 'Test Disease', type: 'disease', isVirulent: false };

    await SocketService.postImmediateSaveModifierNotice(token, actor, affliction, {
      degree: DEGREE_OF_SUCCESS.SUCCESS,
      rawDegree: DEGREE_OF_SUCCESS.SUCCESS,
      incapacitationApplied: false,
    }, 'stage');

    expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
      whisper: ['gm-1'],
      content: expect.stringContaining('PF2E_AFFLICTIONER.FEATS.FAST_RECOVERY_STAGE_CHANGE'),
    }));
  });
});

describe('SocketService reroll confirmation flags', () => {
  beforeEach(() => {
    game.user = { isGM: true };
    let nextHookId = 1;
    global.Hooks = {
      on: jest.fn(() => nextHookId++),
      off: jest.fn(),
    };
  });

  afterEach(() => {
    SocketService._lastRerollOldMessageId = null;
    SocketService._lastRerollConfirmationFlags = null;
    jest.restoreAllMocks();
  });

  test('copies save confirmation flags to the rerolled chat message as it is created', async () => {
    const oldMessage = {
      id: 'old-message-1',
      speaker: { actor: 'actor-1' },
      flags: {
        'pf2e-afflictioner': {
          needsConfirmation: true,
          tokenId: 'token-1',
          actorId: 'actor-1',
          afflictionId: 'affliction-1',
          saveType: 'stage',
          dc: 27,
        },
      },
    };
    const newMessage = {
      speaker: { actor: 'actor-1' },
      flags: { pf2e: { context: { isReroll: true } } },
      update: jest.fn(),
    };

    game.messages = {
      get: jest.fn(id => (id === oldMessage.id ? oldMessage : null)),
      contents: [oldMessage],
    };

    await SocketService.onPf2ePreReroll({ options: { messageId: oldMessage.id } });

    expect(Hooks.on).toHaveBeenCalledWith('createChatMessage', expect.any(Function));
    const onCreate = Hooks.on.mock.calls[0][1];
    const hookId = Hooks.on.mock.results[0].value;

    // An unrelated message first must not use up the listener (Hooks.once did).
    const unrelated = { speaker: { actor: 'someone-else' }, update: jest.fn() };
    await onCreate(unrelated);
    expect(unrelated.update).not.toHaveBeenCalled();
    expect(Hooks.off).not.toHaveBeenCalled();

    await onCreate(newMessage);
    expect(Hooks.off).toHaveBeenCalledWith('createChatMessage', hookId);

    expect(newMessage.update).toHaveBeenCalledWith({
      'flags.pf2e-afflictioner': expect.objectContaining({
        needsConfirmation: true,
        tokenId: 'token-1',
        actorId: 'actor-1',
        afflictionId: 'affliction-1',
        saveType: 'stage',
        dc: 27,
      }),
    });
  });

  // PF2e calls its reroll hooks only on the client that rerolls.
  test('a player rerolling their own save keeps it waiting for the GM', async () => {
    game.user = { isGM: false };
    const save = (id, total, flags) => ({ id, speaker: { actor: 'actor-1' }, rolls: [{ total, formula: '1d20 + 9' }], flags });
    const pending = { needsConfirmation: true, tokenId: 'token-1', actorId: 'actor-1', afflictionId: 'affliction-1', saveType: 'initial', dc: 20 };
    game.messages = {
      get: jest.fn(() => null),
      // An earlier roll came to the same total.
      contents: [save('earlier', 15, {}), save('save', 15, { 'pf2e-afflictioner': pending })],
    };

    await SocketService.onPf2ePreReroll({ total: 15, formula: '1d20 + 9', options: {} });

    const onCreate = Hooks.on.mock.calls[0]?.[1];
    expect(onCreate).toBeDefined();
    const other = { speaker: { actor: 'actor-1' }, flags: {}, update: jest.fn() };
    await onCreate(other);
    expect(other.update).not.toHaveBeenCalled();

    const rerolled = { speaker: { actor: 'actor-1' }, flags: { pf2e: { context: { isReroll: true } } }, update: jest.fn() };
    await onCreate(rerolled);
    expect(rerolled.update).toHaveBeenCalledWith({ 'flags.pf2e-afflictioner': pending });
  });
});
