// The reports workspace's copy, as the wealth app had it. Kept in one place, beside the builder's, so the two
// read as one voice.

const plural = (n, one, many) => (n === 1 ? one : many)

export const REPORTS_STRINGS = {
  untitled: 'Untitled report',
  untitledDashboard: 'Untitled dashboard',
  cancel: 'Cancel',
  close: 'Close',
  tryAgain: 'Try again',
  loadingReports: 'Loading reports…',
  loadingDashboards: 'Loading dashboards…',
  noDashboards: 'You have no dashboards yet.',

  // The workspace around the open report.
  workspace: {
    opening: 'Opening report…',
    readOnly: 'This report was saved by a newer version of the app, so it can’t be changed here.',
    // A report started from a template, while AutoQL fills in its data blocks and once it has.
    filling: (done, total) =>
      `Filling in your data: ${done} of ${total} ${plural(
        total,
        'block',
        'blocks',
      )} so far. You can edit the report once it’s done.`,
    filled: (total) => (total > 1 ? `Your data is in: all ${total} blocks were filled in.` : 'Your data is in.'),
    partlyFilled: (done, total) =>
      `${done} of ${total} blocks were filled in. Select the others to see why, and Rerun them.`,
    notFilled: (total) =>
      total === 1
        ? 'The block couldn’t be filled in. Select it to see why, and Rerun it.'
        : `None of the ${total} blocks could be filled in. Select one to see why, and Rerun it.`,
    fillStalled: 'Filling in your data stopped before it finished. Blocks without data can be rerun.',
    deletedElsewhere: (title) => `“${title}” was deleted in another tab or window.`,
    dashboardsFailed: (reason) => `Dashboards couldn’t be loaded, so only questions can be used: ${reason}`,
    noReports: 'No reports yet. Start one with New report.',
    homeLabel: 'Reports',
    justNow: 'Just now',
    minutesAgo: (n) => (n === 1 ? '1 minute ago' : `${n} minutes ago`),
  },

  // The tab strip.
  tabs: {
    label: 'Report tabs',
    home: 'All reports',
    notSaved: ', not saved',
    close: (title) => `Close ${title}`,
    closeTitle: 'Close',
    resize: 'Drag to resize · double-click to fit the whole title',
    newReport: 'New report',
  },

  // The save control in the builder's toolbar.
  saveStatus: {
    saved: 'Saved',
    savedAt: (time) => `Saved at ${time}`,
    allSaved: 'All changes are saved',
    saving: 'Saving…',
    saveNow: 'Save now (⌘S / Ctrl+S)',
    failed: 'Not saved · Try again',
    tryAgain: 'Try saving again (⌘S / Ctrl+S)',
    conflict: 'Changed elsewhere · Reload',
    reload: 'Open the latest saved version',
  },

  // Saving, and what went wrong.
  save: {
    conflict:
      'This report was changed in another tab or window. Reload to see the latest version — changes made here since then won’t be kept.',
    retrying: 'Trying again shortly.',
  },
  errors: {
    lead: {
      load: 'Reports couldn’t be loaded',
      loadSome: 'Some reports couldn’t be listed',
      open: 'This report couldn’t be opened',
      save: 'This change isn’t saved yet',
      add: 'Nothing was added',
      delete: 'The report wasn’t deleted',
      organizers: 'Folders and tags couldn’t be loaded',
      folder: 'The folder wasn’t saved',
      deleteFolder: 'The folder wasn’t deleted',
      tag: 'The tag wasn’t saved',
      deleteTag: 'The tag wasn’t deleted',
      organize: 'Nothing was changed',
      templates: 'Templates couldn’t be loaded',
      template: 'This template couldn’t be shown',
      openTemplate: 'This template couldn’t be opened',
      editTemplate: 'The template wasn’t saved',
      discardChanges: 'The changes weren’t discarded',
      startFromTemplate: 'The report wasn’t started',
      fill: 'How filling in its data is going couldn’t be checked',
      manageTemplates: 'Templates couldn’t be loaded',
      saveTemplate: 'The template wasn’t saved',
      templateDetails: 'The template wasn’t changed',
      publish: 'The template wasn’t published',
      unpublish: 'The template wasn’t taken back',
      deleteTemplate: 'The template wasn’t deleted',
      categories: 'Categories couldn’t be loaded',
      category: 'The category wasn’t saved',
      deleteCategory: 'The category wasn’t deleted',
    },
    signedOut: 'you’re signed out',
    notFound: 'the report no longer exists (it may have been deleted in another tab)',
    noDataSource: 'this data source is no longer available',
    tooLarge: 'the report is too large (over 5 MB) — remove a block, or show fewer rows',
    titleTooLong: (max) => `report titles can be up to ${max} characters`,
    // An image AutoQL's report service won't keep (RW-392): in a template, in a report, or in a template a report is
    // started from (which only an admin can change).
    templateImageInvalid: 'one of its images can’t be kept in a template — replace it, then try again',
    imageInvalid: 'one of its images can’t be saved — replace it, then try again',
    templateImageUnusable: 'one of the template’s images can’t be used — ask an admin to replace it',
    otherDataSource: 'the report belongs to another data source',
    unreachable: 'couldn’t reach the server',
    serverFailed: 'the server had a problem',
    refused: 'the server didn’t accept it',
    keptChanging: 'blocks kept being added to it in another tab or window while it saved',
    folderGone: 'the folder no longer exists (it may have been deleted in another tab)',
    tagGone: 'the tag no longer exists (it may have been deleted in another tab)',
    folderNameTaken: 'there’s already a folder with that name',
    tagNameTaken: 'there’s already a tag with that name',
    nameInvalid: 'a name can be 1 to 80 characters',
    tooManyTags: 'a report can carry up to 20 tags',
    organizerLimit: 'that’s over the limit of 100 folders and 100 tags',
    reportLimit: 'that’s over the limit of 1,000 reports',
    tooManyReports: 'up to 200 reports can be changed at once',
    templateGone: 'that template isn’t published any more',
    templateDeleted: 'the template no longer exists (it may have been deleted)',
    batchUnderWay: 'reports are still being made from a template; start more once they’re done',
    // One batch at a time in this browser (RW-371).
    batchElsewhere: 'reports are being made from a template in another tab; start more once they’re done there',
    filling: 'its data is still being filled in',
    busy: 'AutoQL is too busy just now',
    forbidden: 'you don’t have permission to manage templates',
    templateNameInvalid:
      'a title can be 1 to 200 characters, a description up to 1,024, and a tag up to 80, without commas',
    categoryNameInvalid: 'a name can be 1 to 256 characters',
    tooManyTemplateTags: 'a template can carry up to 20 tags',
    templateTagInvalid: 'a tag can be up to 80 characters',
    templateLimit: 'that’s over the limit of 500 templates',
    publishLimit: 'a published template can have up to 50 data blocks',
    categoryLimit: 'that’s over the limit of 100 categories',
    categoryGone: 'the category no longer exists (it may have been deleted)',
    categoryNameTaken: 'there’s already a category with that name',
    templateHasData: 'some of the report’s data couldn’t be taken out of it',
    // A block AutoQL's report service doesn't know, so a template can't keep it (`unknown_block_type`). Since RW-392 the
    // service keeps Image blocks, so the message doesn't name one (RW-400).
    templateBlockUnknown: 'one of its blocks is a kind a template can’t keep yet — take it out, then try again',
    blockNotPortable: 'one of its data blocks has no question a template can keep — give it one, or remove it',
    notYourOrganization: 'templates can only be changed for your own organization',
    organizationUnavailable: 'your organization couldn’t be checked just now',
  },

  // New report, from the tab strip: a question, a dashboard, or a blank page.
  newReport: {
    title: 'New report',
    what: 'Start from a question, a dashboard, or a blank page.',
    whatWithoutDashboards: 'Start from a question or a blank page.',
    whatWithTemplates: 'Start from a question, a dashboard, a template, or a blank page.',
    whatWithTemplatesWithoutDashboards: 'Start from a question, a template, or a blank page.',
    template: 'Start from a template',
    templateNote: 'A report laid out for you, with its questions asked again on your data.',
    chooseTemplate: 'Choose a template…',
    startFrom: 'Start from',
    question: 'Start from a question',
    questionLabel: 'Question',
    questionPlaceholder: 'Type a query in your own words',
    questionNote: 'Asked once, and kept as it answers. Rerun asks it again.',
    dashboard: 'Start from a dashboard',
    dashboardLabel: 'Dashboard',
    dashboardOption: (name, tiles) => `${name} · ${tiles} ${plural(tiles, 'tile', 'tiles')}`,
    blank: 'Blank page',
    asking: 'Asking…',
    chooseTiles: 'Choose tiles…',
    create: 'Create report',
    failed: {
      error: 'That question didn’t run.',
      'no-data': 'That question came back with no data to show.',
      unsupported: 'That answer can’t be kept in a report yet.',
    },
  },

  // New report › Start from a template: the templates published for the data source, and one shown as it prints.
  templates: {
    title: 'Start from a template',
    what: 'Its questions are asked again on your data when the report starts, and the report is yours to change.',
    search: 'Search templates by title',
    searchPlaceholder: 'Search templates',
    category: 'Category',
    allCategories: 'All categories',
    tags: 'Tags',
    list: 'Templates',
    loading: 'Loading templates…',
    none: 'No templates have been published for this data source yet.',
    noMatch: 'No templates match.',
    clearFilters: 'Clear filters',
    choose: 'Choose a template to see it here.',
    loadingOne: 'Loading the template…',
    back: 'Back',
    start: 'Start report',
    starting: 'Starting…',
    // Under the templates, with a filter lock to choose: who the report is for, one of three, each saying what it makes.
    // `what` is what the host's values are ("Households"), `one` one of them ("household"). Everything is the host's
    // word for no filter lock ("All households"), or the field's own. A report each is said as "each", so it isn't
    // taken for one report for all of them.
    forAllWhat: 'One report across all of them',
    forSome: (what) => `Specific ${what.toLowerCase()}`,
    forSomeWhat: 'One report for the ones you pick',
    forSomeNone: 'None picked yet',
    forSomePick: 'Pick…',
    forEach: (one) => `Each ${one}`,
    forEachWhat: 'A separate report for each',
    forEachCount: (n, total) => `${n} of ${total} get a report`,
    forEachEdit: 'Edit list…',
    forEachLoading: 'Loading the list…',
    // Without the host's list, a report each is for the values picked: one left out can't have a report of its own.
    forEachExcluded: (what) => `A report for each can’t be made for excluded ${what.toLowerCase()}. Remove them.`,
    startEach: (n) => (n === 1 ? 'Start 1 report' : `Start ${n} reports`),
    tooMany: (max) => `Up to ${max} reports can be started at once. Pick fewer.`,
    // Beside Back and Start while a report for each is chosen, before it's started: about how long it takes.
    takes: (n, minutes) =>
      `${minutes <= 1 ? 'About a minute' : `About ${minutes} minutes`}. Keep this page open while ${
        n === 1 ? 'it’s' : 'they’re'
      } made.`,
    // The list a report for each is made for (RW-371), in the preview's place: every value ticked, to untick any.
    pickTitle: (what) => `${what} for this batch`,
    pickWhat: (n, total) => `${n} of ${total} get a report. Untick any that shouldn’t.`,
    pickSearch: (what) => `Search ${what.toLowerCase()}`,
    pickNone: 'Nothing matches.',
    // Under the list while some are out of sight below.
    pickMore: (n) => `${n} more below`,
    pickAll: 'Tick all',
    untickAll: 'Untick all',
    pickDone: 'Done',
    // Before a batch starts, in a pop-up of its own (RW-385): how many, about how long, and the folder they go into,
    // which can be named (RW-387).
    confirmTitle: (n) => (n === 1 ? 'Make 1 report?' : `Make ${n} reports?`),
    confirmWhat: (time) => `It takes ${time}, and this page has to stay open.`,
    confirmFolder: 'Folder',
    confirmFolderNote:
      'If there’s already a folder with this name, they go into it, and any made there earlier today aren’t made again.',
    // Starting a stopped batch of the template's again, in its folder: it picks up (RW-387).
    confirmFolderPickUp: (day) =>
      `This picks up the batch started on ${day}: any it made in this folder aren’t made again.`,
    // A folder's name typed longer than the service takes.
    confirmFolderTooLong: (max) => `A folder’s name can be up to ${max} characters.`,
    confirmStart: (n) => (n === 1 ? 'Make 1 report' : `Make ${n} reports`),
    about: (minutes) => (minutes <= 1 ? 'about a minute' : `about ${minutes} minutes`),
  },

  // A report for each household from a template (RW-353), made and filled in a few at a time while the home page lists
  // them, in a folder of their own.
  batch: {
    folder: (title, day) => `${title} — ${day}`,
    title: (title, value) => `${title} — ${value}`,
    making: (settled, total, folder) =>
      `Making ${total} ${
        total === 1 ? 'report' : 'reports'
      } in “${folder}”: ${settled} done so far. Keep this page open until ${
        total === 1 ? 'it’s' : 'they’re all'
      } done.`,
    made: (made, total, folder) =>
      made < total
        ? `${made} of ${total} reports ${made === 1 ? 'is' : 'are'} in “${folder}”.`
        : total === 1
        ? `Your report is in “${folder}”.`
        : total === 2
        ? `Both reports are in “${folder}”.`
        : `All ${total} reports are in “${folder}”.`,
    partly: (n) =>
      n === 1
        ? '1 of them is missing some data: open it to see why, and Rerun it.'
        : `${n} of them are missing some data: open one to see why, and Rerun it.`,
    // Made, but not finished here: AutoQL's fill of it went quiet, or filling it in or naming it went wrong.
    unfinished: (n) =>
      n === 1
        ? '1 of them wasn’t finished here: open it to check its data and its name.'
        : `${n} of them weren’t finished here: open them to check their data and names.`,
    // While a batch is being made, and once it's stopped (RW-371).
    stop: 'Stop',
    stopping: (folder) => `Stopping: the reports under way are being finished in “${folder}”.`,
    stopped: (made, total, folder) =>
      `Stopped. ${made} of ${total} reports ${
        made === 1 ? 'is' : 'are'
      } in “${folder}”. Starting the same ones again picks up where it stopped.`,
    // Made for them earlier the same day, in the same folder: not made again.
    skipped: (n) =>
      n === 1
        ? '1 was there already from earlier today, so it wasn’t made again.'
        : `${n} were there already from earlier today, so they weren’t made again.`,
    // A batch picked up after it stopped: made before it stopped, not made again.
    skippedPickedUp: (n) =>
      n === 1
        ? '1 was made before it stopped, so it wasn’t made again.'
        : `${n} were made before it stopped, so they weren’t made again.`,
    allThere: (total, folder) =>
      total === 1 ? `Its report is already in “${folder}”.` : `All ${total} reports are already in “${folder}”.`,
    // Looked up as its report was made, and not there (or not one value): no report for it.
    notFound: (names, more) =>
      `No report was made for ${names.join(', ')}${more ? ` and ${more} more` : ''}: ${
        names.length + more === 1 ? 'it wasn’t' : 'they weren’t'
      } found in your data.`,
    notMade: (n, total, reason) =>
      n === total
        ? `None of the ${total} reports were made: ${reason}.`
        : `${n} of the ${total} reports ${n === 1 ? 'wasn’t' : 'weren’t'} made: ${reason}. Start ${
            n === 1 ? 'it' : 'them'
          } again from the template.`,
  },

  // Report options › Save as template… (an organization's admins): a draft made from the report as it's saved.
  saveAsTemplate: {
    title: 'Save as template',
    what: 'Makes a draft template from this report. Once it’s published, anyone in your organization can start a report from it. It leaves out this report’s data: its answers, table filters, chart legends and Auto Analyze’s wording.',
    check:
      'Remove any client names before you save. The template copies this report’s titles, headings, text, questions and analysis focus exactly as they are.',
    templateTitle: 'Title',
    description: 'Description (optional)',
    category: 'Category (optional)',
    noCategory: 'No category',
    tags: 'Tags (optional)',
    tagsPlaceholder: 'e.g. Quarterly, AUM',
    tagsNote: 'Separate tags with commas.',
    save: 'Save as draft',
    saving: 'Saving…',
    notSaved: 'The report couldn’t be saved first, so no template was made. Try again once it’s saved.',
    blockNotPortable: (block) =>
      `The template wasn’t saved: ${block} has no question a template can keep — give it one, or remove it.`,
    saved: (title) =>
      `“${title}” is saved as a draft. Publish it in Manage templates to let others start reports from it.`,
    manage: 'Manage templates',
  },

  // Manage templates (an organization's admins): its templates, drafts and published, and its categories.
  manageTemplates: {
    title: 'Manage templates',
    what: 'Your organization’s templates. Reports can be started only from published ones. Click a title to rename it.',
    open: 'Manage templates…',
    tabs: 'Templates and categories',
    templatesTab: 'Templates',
    categoriesTab: 'Categories',
    loading: 'Loading…',
    // With none yet: in the middle of the tab, with how one's made and New report.
    noTemplates: 'No templates yet',
    noTemplatesHow: 'Make a report, then save it as a template from its ⋮ menu.',
    newReport: 'New report',
    draft: 'Draft',
    published: 'Published',
    unpublishedChanges: 'Unpublished changes',
    edited: (date) => `Edited ${date}`,
    renameTitle: 'Click to rename',
    edit: 'Edit',
    publish: 'Publish',
    publishChanges: 'Publish changes',
    unpublish: 'Unpublish',
    discardChanges: 'Discard changes',
    discard: 'Discard',
    unpublishAndEdit: 'Unpublish and edit',
    unpublishAndRename: 'Unpublish and rename',
    // A published template's new title, kept with its changes (RW-361).
    titleKept: (title) => `“${title}” is kept with the template’s unpublished changes. Publish them to use it.`,
    delete: 'Delete',
    // What's asked before a change, by the change (RW-370): the question, with the template's or category's name, and
    // what going on means.
    asks: {
      publish: {
        title: (title) => `Publish “${title}”?`,
        what: 'Everyone in your organization can start reports from it.',
      },
      publishChanges: {
        title: (title) => `Publish your changes to “${title}”?`,
        what: 'Reports started from it from now on use them. Reports already made don’t change.',
      },
      unpublish: {
        title: (title) => `Unpublish “${title}”?`,
        what: 'No one can start a report from it until it’s published again. Reports already made from it don’t change.',
      },
      discard: {
        title: (title) => `Discard the unpublished changes to “${title}”?`,
        what: 'It stays as it’s published.',
      },
      // A published template, where its changes can't be kept apart from it until they're published (before RW-361).
      unpublishToEdit: {
        title: (title) => `“${title}” is published. Unpublish it to edit it?`,
        what: 'No reports can be started from it until it’s published again.',
      },
      unpublishToRename: {
        title: (title) => `“${title}” is published. Unpublish it to rename it?`,
        what: 'No reports can be started from it until it’s published again.',
      },
      delete: {
        title: (title) => `Delete “${title}”?`,
        what: 'Reports already made from it keep their copy.',
      },
      deleteCategory: {
        title: (name) => `Delete “${name}”?`,
        what: 'Its templates stay, without a category.',
      },
    },
    save: 'Save',
    noCategories: 'No categories yet',
    newCategory: 'New category',
    newCategoryPlaceholder: 'e.g. Client reviews',
    addCategory: 'Add category',
    rename: 'Rename',
    renameLabel: (name) => `Rename ${name}`,
  },

  // A template opened from Manage templates › Edit (an organization's admins): the whole of it in the builder, its
  // questions asked on the admin's data to show how its reports will look.
  templateEditor: {
    kind: 'Template',
    untitled: 'Untitled template',
    rename: 'Click to rename',
    nameLabel: 'Template name',
    opening: 'Opening the template…',
    details: 'Details…',
    detailsTitle: 'Template details',
    detailsWhat: 'Its title, and how it’s found in Start from a template. They’re saved with the template.',
    detailsInvalid: 'These details can’t be used',
    apply: 'Apply',
    save: 'Save',
    saving: 'Saving…',
    publish: 'Publish',
    publishChanges: 'Publish changes',
    publishing: 'Publishing…',
    // What Publish and Publish changes ask first (RW-370), as Manage templates does.
    publishTitle: (title) => `Publish “${title}”?`,
    publishWhat: 'Everyone in your organization can start reports from it.',
    publishChangesTitle: (title) => `Publish your changes to “${title}”?`,
    publishChangesWhat: 'Reports started from it from now on use them. Reports already made don’t change.',
    discardChanges: 'Discard changes',
    saved: 'Saved. Publish it in Manage templates, or here, to let others start reports from it.',
    savedChanges: 'Saved. Reports are started from the template as it’s published until you publish the changes.',
    leaveTitle: 'Leave without saving?',
    leaveWhat: 'Changes made since the template was last saved will be lost.',
    keepEditing: 'Keep editing',
    leave: 'Leave',
    discardTitle: 'Discard the unpublished changes?',
    discardWhat: 'The template stays as it’s published, and these changes are lost.',
    keep: 'Keep them',
    discard: 'Discard',
    newerVersion: 'This template was saved by a newer version of the app, so it can’t be changed here.',
    publishedNoDrafts: 'This template is published. Unpublish it in Manage templates to edit it.',
    // Its questions, asked on the admin's data while it opens, with the keys fillNoticeOf takes.
    fill: {
      filling: (done, total) =>
        `Asking its questions on your data, to show how its reports will look: ${done} of ${total} so far. You can edit it once they’re answered.`,
      filled: () =>
        'Its questions are answered with your data, to show how its reports will look. The template doesn’t keep the answers.',
      partlyFilled: (done, total) =>
        `${done} of ${total} questions were answered. Select the others to see why, and Rerun them.`,
      notFilled: (total) =>
        total === 1
          ? 'Its question couldn’t be answered. Select its block to see why, and Rerun it.'
          : `None of its ${total} questions could be answered. Select one to see why, and Rerun it.`,
      fillStalled: 'Asking its questions stopped before it finished. Blocks without data can be rerun.',
    },
  },

  // Dashboard tiles into a report: an empty Data block's "Pick dashboard tiles…", or New report from a dashboard.
  tilePicker: {
    titleAdd: 'Add dashboard tiles',
    titleStart: 'Start from a dashboard',
    whatAdd: 'Tick the tiles to add. Each is added as it looks here, and stays that way.',
    whatStart:
      'Every tile is ticked as it loads — untick any you don’t want. Each comes in as it looks here, and stays that way.',
    dashboard: 'Dashboard',
    tiles: 'Tiles',
    noTiles: 'This dashboard has no tiles.',
    untitledTile: 'Untitled',
    noQuestion: 'No question',
    unsupported: 'Pivot tables, network graphs, Sankey charts and treemaps can’t be added yet',
    noData: 'No data to add',
    // Its question ended without an answer: the request failed, or was cut off (RW-374).
    notLoaded: 'Its answer didn’t load. Refresh the dashboard to try again.',
    loading: 'Loading…',
    stillLoading: (n) => (n === 1 ? '1 tile is still loading.' : `${n} tiles are still loading.`),
    tileFailed: (title, message) => `“${title}”: ${message}`,
    tooLarge: (megabytes) =>
      `With these tiles the report would be ${megabytes} MB — more than a report can hold (5 MB). Tick fewer tiles, or show long charts as tables first.`,
    add: (n) => (n === 0 ? 'Add tiles' : n === 1 ? 'Add 1 tile' : `Add ${n} tiles`),
  },

  // An answer or a tile kept as a block ("Add to Report…").
  capture: {
    tooLarge: (rows, max) =>
      `This chart draws ${rows} rows — more than a report keeps (${max}). Narrow the question, or show it as a table first.`,
    tooManyRows: 'too many',
    unsupported:
      'This kind of answer can’t be added to a report yet (pivot tables, network graphs, Sankey charts and treemaps).',
    noData: 'This answer has no data to add.',
    loading: 'This tile hasn’t finished loading.',
    notFound: 'This tile isn’t on the dashboard any more.',
    thisTile: 'This tile',
    thisAnswer: 'This answer',
    quoted: (query) => `“${query}”`,
  },

  // "Add to Report…", from an answer's or a dashboard tile's More menu.
  addToReport: {
    title: 'Add to Report',
    what: (block) =>
      `${block} is added at the end of the report, as it looks now — its data, sorting and chart. It stays as it is when the data changes.`,
    chooseReport: 'Choose a report',
    edited: (date) => `Edited ${date}`,
    newReport: 'Create new report',
    newName: 'Report name',
    newNamePlaceholder: 'e.g. Q3 book of business',
    noDataSource: 'Reports can’t be used until a data source is selected.',
    adding: 'Adding…',
    add: 'Add to report',
    // With enableApproval (RW-372), said under an approved report while it's chosen.
    approved: 'This report is approved. Adding to it returns it to draft.',
  },
}
