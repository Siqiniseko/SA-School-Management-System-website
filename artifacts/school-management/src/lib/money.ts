/** All amounts from the API are in cents. */
export function formatRand(cents: number): string {
  return `R\u00a0${(cents / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}
