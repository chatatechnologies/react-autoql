// A saved query asked again in Data Messenger: the question, the settings its request is run with, how its answer
// is shown, and a short description of those settings for the question's message.
//
// A saved query (a share's `query`) has dashboard tile fields; see sharingApi's REQUEST_FIELDS.

// The fields of an object that are set, or undefined when there are none
const pickSet = (object) => {
  const entries = Object.entries(object).filter(([, value]) => value !== undefined && value !== null)
  return entries.length ? Object.fromEntries(entries) : undefined
}

const hasItems = (value) => Array.isArray(value) && value.length > 0

// "transfer.provider_wallet" -> "Provider wallet"
const humanize = (name) => {
  const text = String(name ?? '')
    .split('.')
    .pop()
    .replace(/_/g, ' ')
    .trim()
  return text ? text[0].toUpperCase() + text.slice(1) : ''
}

// What's different about this saved query from asking its question plainly: its added columns, its filters (locks
// and table filters) and its sorting. Each is { type: 'column' | 'filter' | 'sort', label }.
export const describeSavedQuerySettings = (savedQuery = {}) => {
  const settings = []

  for (const select of savedQuery.columnSelects || []) {
    const sql = select?.columns?.[0]
    const override = (savedQuery.displayOverrides || []).find((o) => o?.table_column === sql)
    const name = override?.english || humanize(sql)
    if (name) settings.push({ type: 'column', label: `+ ${name}` })
  }

  for (const filter of savedQuery.filters || []) {
    const value = filter?.format_txt ?? filter?.value
    if (value === undefined || value === null || value === '') continue
    settings.push({ type: 'filter', label: filter?.filter_type === 'exclude' ? `Not ${value}` : String(value) })
  }

  for (const filter of savedQuery.tableFilters || []) {
    const name = humanize(filter?.name)
    if (!name) continue
    const label = filter?.displayValue ? `${name} ${filter.displayValue}` : `${name}: ${filter?.value ?? ''}`
    settings.push({ type: 'filter', label })
  }

  for (const order of savedQuery.orders || []) {
    const name = humanize(order?.name)
    if (!name) continue
    settings.push({ type: 'sort', label: `${name} ${String(order?.sort).toUpperCase() === 'DESC' ? '↓' : '↑'}` })
  }

  return settings
}

export const getSavedQueryRun = (share) => {
  const savedQuery = share?.query || {}

  return {
    query: savedQuery.query,
    requestParams: pickSet({
      newColumns: hasItems(savedQuery.columnSelects) ? savedQuery.columnSelects : undefined,
      displayOverrides: hasItems(savedQuery.displayOverrides) ? savedQuery.displayOverrides : undefined,
      filters: hasItems(savedQuery.filters) ? savedQuery.filters : undefined,
      orders: hasItems(savedQuery.orders) ? savedQuery.orders : undefined,
      tableFilters: hasItems(savedQuery.tableFilters) ? savedQuery.tableFilters : undefined,
    }),
    // ChatMessage's viewState: what the answer's message starts with
    viewState: pickSet({
      displayType: savedQuery.displayType,
      chartControls: savedQuery.chartControls,
      columnVisibility: savedQuery.columnVisibility,
      tableConfigs: savedQuery.dataConfig,
      // The table shows the saved filters and sort as its own (the request has them applied already)
      tableParams: savedQuery.tableParams,
      formattedTableParams:
        hasItems(savedQuery.tableFilters) || hasItems(savedQuery.orders)
          ? { filters: savedQuery.tableFilters || [], sorters: savedQuery.orders || [] }
          : undefined,
    }),
    settings: describeSavedQuerySettings(savedQuery),
  }
}
