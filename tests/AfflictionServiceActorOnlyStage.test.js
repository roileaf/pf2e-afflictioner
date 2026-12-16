import { AfflictionService } from '../scripts/services/AfflictionService.js';
import { AfflictionEffectBuilder } from '../scripts/services/AfflictionEffectBuilder.js';
import { VisionerIntegrationService } from '../scripts/services/VisionerIntegrationService.js';
import * as AfflictionStore from '../scripts/stores/AfflictionStore.js';

// Hackor: with no token on the scene, changing the stage in the manager updated
// the stored stage but never touched the actor's effect item or conditions.
describe('AfflictionService stage change without a token', () => {
  const stages = [
    { number: 1, effects: 'enfeebled 1', conditions: [{ name: 'enfeebled', value: 1 }], damage: [], weakness: [], duration: { value: 1, unit: 'day' } },
    { number: 2, effects: 'enfeebled 2', conditions: [{ name: 'enfeebled', value: 2 }], damage: [], weakness: [], duration: { value: 1, unit: 'day' } },
  ];
  let actor;
  let affliction;

  beforeEach(() => {
    actor = { id: 'actor-1', name: 'Off-scene PC', items: [], itemTypes: { effect: [] } };
    affliction = { id: 'aff-1', name: 'Gnawing Hunger', currentStage: 1, stages };
    game.i18n.format = jest.fn(key => key);
    ui.notifications.info = jest.fn();
    ui.notifications.warn = jest.fn();
    game.time = { worldTime: 0 };
    game.combat = null;
    global.ChatMessage = { create: jest.fn(), getSpeaker: jest.fn(() => ({})), getWhisperRecipients: jest.fn(() => []) };

    let stored = { ...affliction };
    jest.spyOn(AfflictionStore, 'updateAfflictionForActor').mockImplementation(async (_a, _id, updates) => { stored = { ...stored, ...updates }; });
    jest.spyOn(AfflictionStore, 'getAfflictionForActor').mockImplementation(() => stored);
    jest.spyOn(AfflictionStore, 'removeAfflictionForActor').mockResolvedValue(undefined);
    jest.spyOn(AfflictionEffectBuilder, 'createOrUpdateEffect').mockResolvedValue('Actor.actor-1.Item.effect-1');
    jest.spyOn(AfflictionEffectBuilder, 'applyPersistentConditions').mockResolvedValue(undefined);
    jest.spyOn(AfflictionEffectBuilder, 'applyPersistentDamage').mockResolvedValue(undefined);
    jest.spyOn(VisionerIntegrationService, 'applyStageVisibility').mockResolvedValue(undefined);
    jest.spyOn(VisionerIntegrationService, 'removeStageVisibility').mockResolvedValue(undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  test('manual stage increase rebuilds the stage effect on the actor', async () => {
    await AfflictionService.adjustStageManually(null, affliction, 1, actor);

    expect(AfflictionStore.updateAfflictionForActor).toHaveBeenCalledWith(actor, 'aff-1', expect.objectContaining({ currentStage: 2 }));
    expect(AfflictionEffectBuilder.createOrUpdateEffect).toHaveBeenCalledWith(null, actor, expect.objectContaining({ currentStage: 2 }), expect.objectContaining({ number: 2 }));
    expect(AfflictionEffectBuilder.applyPersistentConditions).toHaveBeenCalledWith(actor, expect.anything(), expect.objectContaining({ number: 2 }));
  });

  test('stores the new effect uuid on the actor when the affliction had none', async () => {
    await AfflictionService.adjustStageManually(null, affliction, 1, actor);

    expect(AfflictionStore.updateAfflictionForActor).toHaveBeenCalledWith(actor, 'aff-1', { appliedEffectUuid: 'Actor.actor-1.Item.effect-1' });
  });

  test('recovering to stage 0 removes the effect item from the actor', async () => {
    const effect = { flags: { 'pf2e-afflictioner': { afflictionId: 'aff-1' } } };
    actor.itemTypes.effect = [effect];
    actor.deleteEmbeddedDocuments = jest.fn().mockResolvedValue([]);
    effect.id = 'effect-1';

    await AfflictionService._applyStageChange(null, affliction, 0, { actor });

    expect(AfflictionStore.removeAfflictionForActor).toHaveBeenCalledWith(actor, 'aff-1');
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['effect-1']);
  });
});
