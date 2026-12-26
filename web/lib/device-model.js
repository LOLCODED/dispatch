import { modelKey } from '@/lib/providers.mjs';
import { setPreference, usePreference } from '@/lib/server-preferences';

const usableModel = (choice, models) => Boolean(choice?.provider) && (!choice.model || !models.length || models.some(model => modelKey(model) === modelKey(choice)));

// The model picked last for new chats on one device; this computer has no origin. A model that device no longer offers is passed over.
export function useDeviceModel(origin, models) {
  const here = usePreference('composer.model'), elsewhere = usePreference('composer.deviceModels'), last = origin ? elsewhere[origin] : here;
  const remember = value => origin ? setPreference('composer.deviceModels', { ...elsewhere, [origin]: value }) : setPreference('composer.model', value);
  return [usableModel(last, models) ? last : null, remember];
}
