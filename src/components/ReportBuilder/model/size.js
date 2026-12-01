// How big a report is, as AutoQL's report service counts it: its JSON in UTF-8. The service keeps a report of up to
// 5 MiB, serialized.

// Adding to a report (blocks, an image) stops short of the service's limit, so a full report can still be edited and
// saved.
export const REPORT_ADD_MAX_BYTES = 4.5 * 1024 * 1024

// A string's length in UTF-8, counted by hand: TextEncoder isn't there in every environment a host tests in.
export const utf8Length = (text) => {
  let bytes = 0
  for (const char of text) {
    const code = char.codePointAt(0)
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

// How big a report (or part of one) is as the service counts it.
export const reportBytes = (value) => utf8Length(JSON.stringify(value) ?? '')
