export function chooseDefaultBusiness(
  businesses: Array<{ id: string }>,
  activeId: string,
): string {
  if (businesses.some((business) => business.id === activeId)) return activeId;
  if (businesses.length === 1) return businesses[0]!.id;
  return "";
}
