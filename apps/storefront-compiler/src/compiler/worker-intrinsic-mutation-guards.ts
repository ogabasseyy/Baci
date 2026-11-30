export function buildWorkerIntrinsicMutationGuardsSnippet(): string {
  return `
function toSafePropertyKey(prop) {
  const holder = SAFE_OBJ_CREATE(null);
  holder[prop] = 1;
  return SAFE_REFLECT_KEYS(holder)[0];
}

function snapshotIntrinsicDescriptor(desc) {
  if (desc === null || (typeof desc !== 'object' && typeof desc !== 'function')) {
    throw new SAFE_TYPE_ERROR('Property description must be an object');
  }
  const snap = SAFE_OBJ_CREATE(null);
  if ('enumerable' in desc) snap.enumerable = Boolean(desc.enumerable);
  if ('configurable' in desc) snap.configurable = Boolean(desc.configurable);
  const hasValue = 'value' in desc;
  if (hasValue) snap.value = desc.value;
  const hasWritable = 'writable' in desc;
  if (hasWritable) snap.writable = Boolean(desc.writable);
  const hasGet = 'get' in desc;
  if (hasGet) {
    const g = desc.get;
    if (g !== undefined && typeof g !== 'function') throw new SAFE_TYPE_ERROR('Getter must be a function');
    snap.get = g;
  }
  const hasSet = 'set' in desc;
  if (hasSet) {
    const s = desc.set;
    if (s !== undefined && typeof s !== 'function') throw new SAFE_TYPE_ERROR('Setter must be a function');
    snap.set = s;
  }
  if ((hasGet || hasSet) && (hasValue || hasWritable)) {
    throw new SAFE_TYPE_ERROR('Invalid property descriptor');
  }
  return snap;
}

function GuardedProxy(target, handler) {
  if (!new.target) throw new SAFE_TYPE_ERROR("Constructor Proxy requires 'new'");
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) {
    throw new SAFE_TYPE_ERROR('Proxying intrinsics is forbidden');
  }
  return new SAFE_PROXY(target, handler);
}
SAFE_DELETE_PROP(GuardedProxy, 'prototype');
GuardedProxy.revocable = function guardedProxyRevocable(target, handler) {
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) {
    throw new SAFE_TYPE_ERROR('Proxying intrinsics is forbidden');
  }
  return SAFE_PROXY_REVOCABLE(target, handler);
};
globalThis.Proxy = GuardedProxy;
PROTECTED_INTRINSIC_SET.add(GuardedProxy);
RAW_INTRINSIC_TARGETS.push(GuardedProxy);

Object.defineProperty = function guardedDefineProperty(target, prop, desc) {
  if (!SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) return SAFE_DEFINE_PROP(target, prop, desc);
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) {
    return SAFE_DEFINE_PROP(target, prop, desc);
  }
  const key = toSafePropertyKey(prop);
  const snap = snapshotIntrinsicDescriptor(desc);
  if (snap.configurable !== true) {
    throw new SAFE_TYPE_ERROR('Non-configurable intrinsic mutation is forbidden');
  }
  return SAFE_DEFINE_PROP(target, key, snap);
};
Object.defineProperties = function guardedDefineProperties(target, props) {
  if (!SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target) || props === null || props === undefined) {
    return SAFE_DEFINE_PROPS(target, props);
  }
  const propObj = SAFE_OBJECT(props);
  const pKeys = SAFE_REFLECT_KEYS(propObj);
  const safeBag = SAFE_OBJ_CREATE(null);
  for (let i = 0; i < pKeys.length; i++) {
    const k = pKeys[i];
    const ownDesc = SAFE_GET_OWN_DESC(propObj, k);
    if (ownDesc && ownDesc.enumerable) {
      const snap = snapshotIntrinsicDescriptor(propObj[k]);
      if (snap.configurable !== true) throw new SAFE_TYPE_ERROR('Non-configurable intrinsic mutation is forbidden');
      const bagEntry = SAFE_OBJ_CREATE(null);
      bagEntry.enumerable = true;
      bagEntry.configurable = true;
      bagEntry.value = snap;
      SAFE_DEFINE_PROP(safeBag, k, bagEntry);
    }
  }
  return SAFE_DEFINE_PROPS(target, safeBag);
};
Reflect.defineProperty = function guardedReflectDefineProperty(target, prop, desc) {
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) {
    return SAFE_REFLECT_DEF_PROP(target, prop, desc);
  }
  if (!SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) return SAFE_REFLECT_DEF_PROP(target, prop, desc);
  const key = toSafePropertyKey(prop);
  const snap = snapshotIntrinsicDescriptor(desc);
  if (snap.configurable !== true) return false;
  return SAFE_REFLECT_DEF_PROP(target, key, snap);
};
Object.freeze = function guardedFreeze(target) {
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) {
    throw new SAFE_TYPE_ERROR('Freezing intrinsics is forbidden');
  }
  return SAFE_OBJ_FREEZE(target);
};
Object.seal = function guardedSeal(target) {
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) {
    throw new SAFE_TYPE_ERROR('Sealing intrinsics is forbidden');
  }
  return SAFE_OBJ_SEAL(target);
};
Object.preventExtensions = function guardedPreventExtensions(target) {
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) {
    throw new SAFE_TYPE_ERROR('Preventing intrinsic extensions is forbidden');
  }
  return SAFE_OBJ_PREVENT_EXT(target);
};
Reflect.preventExtensions = function guardedReflectPreventExtensions(target) {
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) return false;
  return SAFE_REFLECT_PREVENT_EXT(target);
};
`;
}
