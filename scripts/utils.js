import { getSystemFlags } from './systemCompat.js';

/**
 * True on exactly one client: the active GM. With two GMs logged in, plain `isGM` guards made
 * both of them advance timers and add afflictions, so everything happened twice.
 */
export function isActiveGM() {
  if (!game.user?.isGM) return false;
  const activeGM = game.users?.activeGM;
  return !activeGM || activeGM.id === game.user.id;
}

const SKIP_CACHE_LIMIT = 500;

/** Add an id to a bounded "already checked, nothing to do" set (oldest entries drop first). */
export function rememberSkip(set, id) {
  if (!id) return;
  if (set.size >= SKIP_CACHE_LIMIT) set.delete(set.values().next().value);
  set.add(id);
}

/**
 * Resolve a chat card's origin item. World items resolve synchronously; compendium entries come
 * back from fromUuidSync as index data without full system data, so those still load async.
 */
export async function resolveOriginItem(uuid) {
  if (!uuid) return null;
  try {
    const cached = globalThis.fromUuidSync?.(uuid, { strict: false });
    if (cached?.system && typeof cached.update === 'function') return cached;
  } catch {
    // fall through to the async lookup
  }
  try {
    return await fromUuid(uuid);
  } catch {
    return null;
  }
}

/**
 * Delete several embedded items from one actor in a single request (one round-trip and one actor
 * re-prep instead of one per item). Falls back to per-item deletes for doubles without the API.
 */
export async function deleteActorItems(actor, items) {
  const list = (items ?? []).filter(Boolean);
  if (!list.length) return;
  if (typeof actor?.deleteEmbeddedDocuments === 'function') {
    const ids = [...new Set(list.map(item => item.id).filter(id => id && actor.items?.has?.(id) !== false))];
    if (ids.length) await actor.deleteEmbeddedDocuments('Item', ids);
    return;
  }
  for (const item of list) await item.delete();
}

/**
 * Run `onMatch` for the first created chat message that passes `predicate`, then unregister.
 * Unlike Hooks.once, an unrelated message arriving first doesn't use up the listener, and a
 * cancelled roll doesn't leave it registered forever: it's removed on match, on timeout, or by
 * calling the returned stop function.
 */
export function watchChatMessage(predicate, onMatch, { timeoutMs = 30000 } = {}) {
  let hookId = null;
  let timer = null;
  const stop = () => {
    if (hookId !== null) {
      Hooks.off('createChatMessage', hookId);
      hookId = null;
    }
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  hookId = Hooks.on('createChatMessage', (message, ...args) => {
    if (!predicate(message)) return;
    stop();
    return onMatch(message, ...args);
  });
  timer = setTimeout(stop, timeoutMs);
  return stop;
}

/**
 * Returns true if an affliction should be silently skipped during processing.
 * Callers should do: if (shouldSkipAffliction(affliction)) continue; // or return;
 */
export function shouldSkipAffliction(affliction) {
  if (!affliction) return true;
  if (affliction.skip === true) return true;
  if (!affliction.stages || affliction.stages.length === 0) return true;
  return false;
}

export function shouldSkipPromptAffliction(affliction) {
  if (affliction?.isEffectOnly) return false;
  return shouldSkipAffliction(affliction);
}

export function extractMessageAfflictionContext(message) {
  const context = {};
  const flags = getSystemFlags(message);
  const flagDcContext = flags?.context?.dc;
  const flagDc = flagDcContext?.value;
  if (Number.isFinite(flagDc) && isAfflictionSaveFlagDc(flags?.context, flagDcContext)) context.dc = flagDc;

  const origin = flags?.origin;
  const castRank = Number(origin?.castRank);
  if (origin?.type === 'spell' && Number.isFinite(castRank)) {
    context.incapacitationSpellRank = castRank;
  }

  const content = message?.content || '';
  const root = createMessageContentRoot(content);
  if (root) {
    const dcElement = root.querySelector('[data-action="spell-save"][data-dc], [data-dc], [data-pf2-dc]');
    const dc = parseInt(dcElement?.dataset?.dc ?? dcElement?.dataset?.pf2Dc);
    if (Number.isFinite(dc)) context.dc = dc;

    const saveType = dcElement?.dataset?.save || dcElement?.dataset?.saveType || dcElement?.dataset?.pf2Check;
    if (isSaveType(saveType)) context.saveType = saveType.toLowerCase();
  } else {
    const dcMatch = content.match(/data-dc=["'](\d+)["']/i) || content.match(/data-pf2-dc=["'](\d+)["']/i);
    if (dcMatch) context.dc = parseInt(dcMatch[1]);

    const saveMatch = content.match(/data-save=["'](\w+)["']/i) ||
      content.match(/data-save-type=["'](\w+)["']/i) ||
      content.match(/data-pf2-check=["'](\w+)["']/i);
    if (saveMatch && isSaveType(saveMatch[1])) context.saveType = saveMatch[1].toLowerCase();
  }

  return context;
}

export function applyMessageAfflictionContext(afflictionData, message) {
  if (!afflictionData) return afflictionData;

  const context = extractMessageAfflictionContext(message);
  if (context.dc) afflictionData.dc = context.dc;
  if (context.saveType) afflictionData.saveType = context.saveType;
  if (context.incapacitationSpellRank) afflictionData.incapacitationSpellRank = context.incapacitationSpellRank;
  return afflictionData;
}

function createMessageContentRoot(content) {
  if (!content || typeof document === 'undefined') return null;
  const root = document.createElement('div');
  root.innerHTML = content;
  return root;
}

function isSaveType(value) {
  return ['fortitude', 'reflex', 'will'].includes(String(value || '').toLowerCase());
}

function isAfflictionSaveFlagDc(messageContext, dcContext) {
  if (messageContext?.type === 'attack-roll') return false;
  if (dcContext?.scope === 'attack') return false;
  if (dcContext?.slug === 'armor') return false;
  return true;
}
