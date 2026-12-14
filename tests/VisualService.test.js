const MODULE_ID = 'pf2e-afflictioner';

function hasProperty(object, path) {
  if (!object || !path) return false;
  if (Object.prototype.hasOwnProperty.call(object, path)) return true;
  if (Object.keys(object).some((key) => key.startsWith(`${path}.`))) return true;

  return path.split('.').reduce((current, part) => current?.[part], object) !== undefined;
}

async function importVisualService() {
  return import('../scripts/services/VisualService.js');
}

describe('VisualService hook registration', () => {
  let hooks;

  beforeEach(() => {
    jest.resetModules();
    hooks = new Map();

    global.Hooks = {
      on: jest.fn((eventName, callback) => {
        hooks.set(eventName, callback);
        return callback;
      }),
    };
    global.canvas = {
      tokens: {
        placeables: [],
      },
    };
    global.foundry = {
      utils: {
        hasProperty,
      },
    };
    global.game.settings.get = jest.fn(() => true);
  });

  test('does not attach indicator refreshes to the per-frame refreshToken hook', async () => {
    await importVisualService();

    expect(hooks.has('refreshToken')).toBe(false);
    expect(hooks.has('canvasReady')).toBe(true);
    expect(hooks.has('createItem')).toBe(true);
    expect(hooks.has('updateItem')).toBe(true);
    expect(hooks.has('deleteItem')).toBe(true);
    expect(hooks.has('updateActor')).toBe(true);
    expect(hooks.has('controlToken')).toBe(true);
  });

  test('item hooks refresh active tokens for the owning actor', async () => {
    const { VisualService } = await importVisualService();
    const refreshSpy = jest.spyOn(VisualService, 'refreshTokenIndicator').mockImplementation(() => {});
    const token = { id: 'token-1' };
    const actor = {
      getActiveTokens: jest.fn(() => [token]),
    };

    hooks.get('createItem')({ actor });

    expect(actor.getActiveTokens).toHaveBeenCalledWith(true, false);
    expect(refreshSpy).toHaveBeenCalledWith(token);
  });

  test('updateActor refreshes only when actor state can affect afflictions', async () => {
    const { VisualService } = await importVisualService();
    const refreshSpy = jest.spyOn(VisualService, 'refreshTokenIndicator').mockImplementation(() => {});
    const token = { id: 'token-1' };
    const actor = {
      getActiveTokens: jest.fn(() => [token]),
    };

    hooks.get('updateActor')(actor, { name: 'New Name' });
    expect(refreshSpy).not.toHaveBeenCalled();

    hooks.get('updateActor')(actor, { system: { attributes: { hp: { value: 5 } } } });
    expect(refreshSpy).toHaveBeenCalledWith(token);

    refreshSpy.mockClear();
    hooks.get('updateActor')(actor, { [`flags.${MODULE_ID}.afflictions`]: { poison: {} } });
    expect(refreshSpy).toHaveBeenCalledWith(token);
  });

  test('only the active GM writes indicators when a GM is online', async () => {
    const { VisualService } = await importVisualService();
    const makeToken = () => ({
      document: {
        texture: { tint: '#ffffff' },
        _source: { texture: { tint: '#ffffff' } },
        isOwner: true,
        getFlag: jest.fn(() => undefined),
        update: jest.fn(async () => {}),
      },
    });
    const previousUser = global.game.user;
    const previousUsers = global.game.users;
    try {
      global.game.users = { activeGM: { id: 'gm-1' } };

      global.game.user = { id: 'player-1', isGM: false };
      const ownerToken = makeToken();
      await VisualService.addIndicatorElement(ownerToken);
      expect(ownerToken.document.update).not.toHaveBeenCalled();

      global.game.user = { id: 'gm-2', isGM: true };
      const otherGmToken = makeToken();
      await VisualService.addIndicatorElement(otherGmToken);
      expect(otherGmToken.document.update).not.toHaveBeenCalled();

      global.game.user = { id: 'gm-1', isGM: true };
      const activeGmToken = makeToken();
      await VisualService.addIndicatorElement(activeGmToken);
      expect(activeGmToken.document.update).toHaveBeenCalledTimes(1);
    } finally {
      global.game.user = previousUser;
      global.game.users = previousUsers;
    }
  });

  test('controlToken refreshes the controlled token once', async () => {
    const { VisualService } = await importVisualService();
    const refreshSpy = jest.spyOn(VisualService, 'refreshTokenIndicator').mockImplementation(() => {});
    const token = { id: 'token-1' };

    hooks.get('controlToken')(token, false);
    expect(refreshSpy).not.toHaveBeenCalled();

    hooks.get('controlToken')(token, true);
    expect(refreshSpy).toHaveBeenCalledWith(token);
  });

  test('tints Foundry 14 default-white tokens and removes only its own tint', async () => {
    const { VisualService } = await importVisualService();
    const document = {
      texture: { tint: { toString: () => '#ffffff' } },
      _source: { texture: { tint: '#ffffff' } },
      setFlag: jest.fn(),
      unsetFlag: jest.fn(),
      update: jest.fn(async change => {
        document.texture.tint = change['texture.tint'] ?? '#ffffff';
        document._source.texture.tint = change['texture.tint'];
      }),
    };
    const token = { document };

    await VisualService.addIndicatorElement(token);
    expect(document.update).toHaveBeenCalledWith(expect.objectContaining({ 'texture.tint': '#ffdfdf' }));

    await VisualService.removeIndicatorElement(token);
    expect(document.update).toHaveBeenLastCalledWith(expect.objectContaining({ 'texture.tint': null }));

    document.texture.tint = '#123456';
    document._source.texture.tint = '#123456';
    document.update.mockClear();
    await VisualService.removeIndicatorElement(token);
    expect(document.update).not.toHaveBeenCalled();
  });
});
