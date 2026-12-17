import type { I18nKey } from '@shared/i18n'

/** MediaError.code -> o'zbekcha matn kaliti */
export function mediaErrorKey(code: number | undefined): I18nKey {
  switch (code) {
    case 1:
      return 'player.err.aborted'
    case 2:
      return 'player.err.network'
    case 3:
      return 'player.err.decode'
    case 4:
      return 'player.err.unsupported'
    default:
      return 'player.err.generic'
  }
}
