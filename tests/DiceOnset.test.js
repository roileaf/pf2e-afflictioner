import { AfflictionParser } from '../scripts/services/AfflictionParser.js';
import { AfflictionService } from '../scripts/services/AfflictionService.js';
import { AfflictionConflictDetector } from '../scripts/services/AfflictionConflictDetector.js';
import { AfflictionEditorService } from '../scripts/services/AfflictionEditorService.js';
import { AfflictionChatService } from '../scripts/services/AfflictionChatService.js';
import { AfflictionEffectBuilder } from '../scripts/services/AfflictionEffectBuilder.js';
import * as Store from '../scripts/stores/AfflictionStore.js';

const DAY = 86400;

describe('variable onset (issue 34)', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('parsing', () => {
    test('Malaria style onset keeps its dice formula', () => {
      expect(AfflictionParser.extractOnset('<p><strong>Onset</strong> 1d6+6 days</p>'))
        .toEqual({ formula: '1d6+6', value: null, unit: 'day', isDice: true });
    });

    test.each([
      ['3', { value: 3, unit: 'day', isDice: false }],
      [' 1d6 + 6 ', { formula: '1d6+6', value: null, unit: 'day', isDice: true }],
      ['2D4-1', { formula: '2d4-1', value: null, unit: 'day', isDice: true }],
      ['', null],
      ['0', null],
      ['abc', null],
      [5, { value: 5, unit: 'day', isDice: false }],
    ])('editor input %p', (input, expected) => {
      expect(AfflictionParser.parseDurationInput(input, 'day')).toEqual(expected);
    });

    test('labels show the formula for dice and the number otherwise', () => {
      expect(AfflictionParser.formatDurationLabel({ formula: '1d6+6', value: null, unit: 'day', isDice: true })).toBe('1d6+6 day(s)');
      expect(AfflictionParser.formatDurationLabel({ value: 2, unit: 'hour', isDice: false })).toBe('2 hour(s)');
    });
  });

  describe('rolling', () => {
    test('dice onset rolls once and returns the resolved duration without mutating the definition', async () => {
      const onset = { formula: '1d6+6', value: null, unit: 'day', isDice: true };
      jest.spyOn(global, 'Roll').mockImplementation(function (formula) {
        this.formula = formula; this.total = 9; this.evaluate = async () => this;
      });
      const result = await AfflictionParser.resolveOnsetDuration(onset, 'Malaria');
      expect(result).toEqual({ seconds: 9 * DAY, resolved: { value: 9, unit: 'day' } });
      expect(onset.value).toBeNull();
    });

    test('fixed onset needs no roll', async () => {
      expect(await AfflictionParser.resolveOnsetDuration({ value: 2, unit: 'day', isDice: false }, 'X'))
        .toEqual({ seconds: 2 * DAY, resolved: { value: 2, unit: 'day' } });
      expect(await AfflictionParser.resolveOnsetDuration(null, 'X')).toEqual({ seconds: 0, resolved: null });
    });

    test('fallback roller honours the modifier', () => {
      jest.spyOn(Math, 'random').mockReturnValue(0); // every die shows 1
      expect(AfflictionParser._rollFormulaFallback('1d6+6')).toBe(7);
      expect(AfflictionParser._rollFormulaFallback('2d4-1')).toBe(1);
      expect(AfflictionParser._rollFormulaFallback('3d8')).toBe(3);
    });
  });

  describe('initial save', () => {
    let value;
    beforeEach(() => {
      game.combat = null;
      game.time = { worldTime: 100 };
      game.settings.get = jest.fn(() => null);
      value = {
        id: 'malaria', name: 'Malaria', type: 'disease', currentStage: -1, needsInitialSave: true,
        onset: { formula: '1d6+6', value: null, unit: 'day', isDice: true },
        stages: [1, 2].map(number => ({ number, duration: { value: 1, unit: 'day' }, damage: [], conditions: [] }))
      };
      jest.spyOn(Store, 'updateAffliction').mockImplementation(async (_t, _id, updates) => Object.assign(value, updates));
      jest.spyOn(Store, 'getAffliction').mockImplementation(() => value);
      jest.spyOn(AfflictionService, 'applyStageEffects').mockResolvedValue();
      jest.spyOn(AfflictionChatService, 'postStageChange').mockResolvedValue();
      jest.spyOn(AfflictionEffectBuilder, 'createOrUpdateEffect').mockResolvedValue();
      jest.spyOn(global, 'Roll').mockImplementation(function (formula) {
        this.formula = formula; this.total = 10; this.evaluate = async () => this;
      });
    });

    test('failed save rolls the onset and schedules the first save after it', async () => {
      const token = { id: 't', name: 'Target', actor: { name: 'Target', system: { details: { level: { value: 1 } } } } };
      await AfflictionService.handleInitialSave(token, value, 5, 20);
      expect(value).toMatchObject({
        currentStage: 0, inOnset: true,
        onsetRemaining: 10 * DAY,
        onsetResolvedDuration: { value: 10, unit: 'day' },
        nextSaveTimestamp: 100 + 10 * DAY
      });
      expect(value.onset).toEqual({ formula: '1d6+6', value: null, unit: 'day', isDice: true });
      expect(AfflictionEffectBuilder.createOrUpdateEffect).toHaveBeenCalledWith(
        token, token.actor, value, expect.objectContaining({ duration: { value: 10, unit: 'day' } })
      );
    });
  });

  describe('editing and conflicts', () => {
    test('validation accepts dice onsets and rejects malformed formulas', () => {
      const ok = AfflictionEditorService.validateEditedData({ onset: { formula: '1d6+6', value: null, unit: 'day', isDice: true } });
      expect(ok.errors ?? ok).not.toEqual(expect.arrayContaining([expect.stringMatching(/Onset/)]));
      const bad = AfflictionEditorService.validateEditedData({ onset: { formula: '1dx', value: null, unit: 'day', isDice: true } });
      expect(bad.errors ?? bad).toEqual(expect.arrayContaining([expect.stringMatching(/Onset formula/)]));
    });

    test('conflict detection compares formulas', () => {
      const dice = { formula: '1d6+6', value: null, unit: 'day', isDice: true };
      expect(AfflictionConflictDetector.isOnsetEqual(dice, { ...dice })).toBe(true);
      expect(AfflictionConflictDetector.isOnsetEqual(dice, { ...dice, formula: '1d6' })).toBe(false);
      expect(AfflictionConflictDetector.isOnsetEqual(dice, { value: 7, unit: 'day', isDice: false })).toBe(false);
    });
  });
});
