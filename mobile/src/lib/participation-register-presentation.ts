/** The full-day interval on an academic daily register is a storage boundary,
 * not a lesson time. Other sources retain their existing presentation. */
export function participationRegisterPresentation(sourceKind: string | undefined) {
  return sourceKind === 'daily_class'
    ? { subtitle: 'Daily attendance', showInterval: false }
    : { subtitle: 'Activity attendance', showInterval: true };
}
