import { MODULE_ID } from '../constants.js';
import * as AfflictionStore from '../stores/AfflictionStore.js';

const AFFLICTION_TINT = '#ffdfdf';

function getStoredTint(token) {
  return token?.document?._source?.texture?.tint ?? token?.document?.texture?.tint;
}

function getItemActor(item) {
  return item?.actor ?? (typeof item?.parent?.getActiveTokens === 'function' ? item.parent : null);
}

function getActiveTokensForActor(actor) {
  if (!actor) return [];
  if (typeof actor.getActiveTokens === 'function') return actor.getActiveTokens(true, false) ?? [];

  const placeables = canvas?.tokens?.placeables ?? [];
  return placeables.filter(token => token.actor?.id === actor.id);
}

// These hooks run on every client. With a GM online only the active GM writes the indicator, so
// the GM and each owner no longer race to write the same flag and tint. Without one, owners can.
function canModifyToken(token) {
  const doc = token?.document;
  if (!doc) return false;

  const activeGM = game.users?.activeGM;
  if (activeGM) return activeGM.id === game.user.id;

  return (
    game.user.isGM ||
    doc.canUserModify?.(game.user, 'update') ||
    doc.isOwner === true
  );
}

function hasChangedProperty(changes, path) {
  if (!changes || !path) return false;

  if (globalThis.foundry?.utils?.hasProperty?.(changes, path)) return true;
  if (Object.prototype.hasOwnProperty.call(changes, path)) return true;
  if (Object.keys(changes).some(key => key.startsWith(`${path}.`))) return true;

  return path.split('.').reduce((current, part) => current?.[part], changes) !== undefined;
}

function actorChangeCanAffectAfflictions(changes) {
  return (
    hasChangedProperty(changes, 'system') ||
    hasChangedProperty(changes, `flags.${MODULE_ID}.afflictions`)
  );
}

function refreshActorTokens(actor) {
  for (const token of getActiveTokensForActor(actor)) {
    VisualService.refreshTokenIndicator(token);
  }
}

export class VisualService {
  static async addAfflictionIndicator(token) {
    if (!game.settings.get(MODULE_ID, 'showVisualIndicators')) return;

    await this.refreshTokenIndicator(token);
  }

  static async removeAfflictionIndicator(token) {
    const afflictions = AfflictionStore.getAfflictions(token);

    if (Object.keys(afflictions).length === 0) {
      await this.refreshTokenIndicator(token);
    }
  }

  static async refreshTokenIndicator(token, showIndicators = game.settings.get(MODULE_ID, 'showVisualIndicators')) {
    if (!showIndicators) {
      await this.removeIndicatorElement(token);
      return;
    }

    const afflictions = AfflictionStore.getAfflictions(token);
    const hasAfflictions = Object.keys(afflictions).length > 0;

    if (hasAfflictions) {
      await this.addIndicatorElement(token);
    } else {
      await this.removeIndicatorElement(token);
    }
  }

  // Flag and tint go out as one token update (one broadcast, one redraw) instead of two.
  static async addIndicatorElement(token) {
    if (!canModifyToken(token)) return;

    const update = {};
    if (token.document.getFlag?.(MODULE_ID, 'hasAffliction') !== true) {
      update[`flags.${MODULE_ID}.hasAffliction`] = true;
    }

    const tint = getStoredTint(token);
    if (!tint || String(tint) === '#ffffff') {
      update['texture.tint'] = AFFLICTION_TINT;
    }

    if (Object.keys(update).length) await token.document.update(update);
  }

  static async removeIndicatorElement(token) {
    if (!canModifyToken(token)) return;

    const update = {};
    if (token.document.getFlag?.(MODULE_ID, 'hasAffliction') !== undefined) {
      // v14 removes keys with the ForcedDeletion operator (what unsetFlag uses); v13 uses "-=".
      const ForcedDeletion = globalThis.foundry?.data?.operators?.ForcedDeletion;
      if (ForcedDeletion) update.flags = { [MODULE_ID]: { hasAffliction: new ForcedDeletion() } };
      else update[`flags.${MODULE_ID}.-=hasAffliction`] = null;
    }

    if (String(getStoredTint(token)) === AFFLICTION_TINT) {
      update['texture.tint'] = null;
    }

    if (Object.keys(update).length) await token.document.update(update);
  }

  static async refreshAllIndicators() {
    if (!canvas.tokens) return;

    const showIndicators = game.settings.get(MODULE_ID, 'showVisualIndicators');
    await Promise.all(canvas.tokens.placeables.map(token => this.refreshTokenIndicator(token, showIndicators)));
  }
}

Hooks.on('createItem', (item) => refreshActorTokens(getItemActor(item)));
Hooks.on('updateItem', (item) => refreshActorTokens(getItemActor(item)));
Hooks.on('deleteItem', (item) => refreshActorTokens(getItemActor(item)));

Hooks.on('updateActor', (actor, changes) => {
  if (actorChangeCanAffectAfflictions(changes)) refreshActorTokens(actor);
});

Hooks.on('controlToken', (token, controlled) => {
  if (controlled) VisualService.refreshTokenIndicator(token);
});

Hooks.on('canvasReady', () => {
  VisualService.refreshAllIndicators();
});
