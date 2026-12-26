/* 怎么全是毛玻璃（左右边栏整合）—— SillyTavern 第三方扩展
   不依赖酒馆助手：预设 / 世界书管理页使用本扩展内置的原生接口层。
   内容 = 右侧边栏整合版（基于测试0.16，含后续更新）+ 左侧边栏（原 V.1.1-左侧边栏）。
   每个脚本仍保留自己的闭包与状态，公共逻辑未重复实现，因此不会互相覆盖。 */
/* 原生替换层：预设 / 世界书。只依赖 SillyTavern 自带模块，不需要酒馆助手。 */
;(function () {
  const W = (window.parent && window.parent !== window) ? window.parent : window
  const D = W.document
  const ctx = () => (W.SillyTavern && W.SillyTavern.getContext) ? W.SillyTavern.getContext() : null
  const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)))
  const arr = a => (Array.isArray(a) ? a : [])
  const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o)
  const uuid = () => (W.crypto && W.crypto.randomUUID) ? W.crypto.randomUUID() : 'moli' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  const numv = v => (v === null || v === undefined || v === '') ? undefined : (Number.isFinite(+v) ? +v : undefined)
  const boolv = v => !!v

  const mods = new Map()
  const loadMod = name => {
    if (!mods.has(name)) mods.set(name, import(new W.URL('scripts/' + name, D.baseURI).href).catch(e => { console.warn('[毛玻璃] 加载原生模块失败：' + name, e); return null }))
    return mods.get(name)
  }
  let wiMod = null
  let oaiMod = null
  const wiReady = loadMod('world-info.js').then(m => (wiMod = m))
  const oaiReady = loadMod('openai.js').then(m => (oaiMod = m))

  // ==================== 预设 ====================
  const PH = new Set(['worldInfoBefore', 'personaDescription', 'charDescription', 'charPersonality', 'scenario', 'worldInfoAfter', 'dialogueExamples', 'chatHistory'])
  const SYS = new Set(['main', 'nsfw', 'jailbreak', 'enhanceDefinitions'])
  const NAMES_FROM = { none: -1, default: 0, content: 2, completion: 1 }
  const NAMES_TO = { '-1': 'none', '0': 'default', '1': 'completion', '2': 'content' }

  const pmOf = () => { try { const c = ctx(); return c && c.getPresetManager ? c.getPresetManager('openai') : null } catch (e) { return null } }
  const filePresets = pm => { try { return pm.getPresetList() } catch (e) { return { presets: [], preset_names: {} } } }
  const findFilePreset = (pm, name) => {
    if (!pm || !name) return null
    try {
      const list = pm.getPresetList()
      let idx = -1
      if (Array.isArray(list.preset_names)) idx = list.preset_names.indexOf(name)
      else if (list.preset_names && Object.prototype.hasOwnProperty.call(list.preset_names, name)) idx = +list.preset_names[name]
      if (Number.isInteger(idx) && idx >= 0) return list.presets[idx] || null
    } catch (e) {}
    return null
  }
  function getPresetNames() {
    const pm = pmOf(); if (!pm) return ['in_use']
    const names = []
    try { for (const n of (pm.getAllPresets() || [])) if (n) names.push(n) } catch (e) {}
    return ['in_use', ...new Set(names)]
  }
  function getLoadedPresetName() { const pm = pmOf(); try { return pm ? (pm.getSelectedPresetName() || '') : '' } catch (e) { return '' } }

  function toTHPrompt(p, orderMap) {
    const sys = p.system_prompt === true && !p.marker
    const ph = p.marker === true
    const out = {
      id: p.identifier,
      name: p.name || 'unnamed',
      enabled: orderMap.has(p.identifier) ? !!orderMap.get(p.identifier) : (p.enabled !== undefined ? !!p.enabled : true),
      role: p.role || 'system',
    }
    if (!sys) {
      if (p.injection_position === 1) out.position = { type: 'in_chat', depth: Number.isFinite(p.injection_depth) ? p.injection_depth : 4, order: Number.isFinite(p.injection_order) ? p.injection_order : 100 }
      else out.position = { type: 'relative' }
    }
    if (sys || !ph) out.content = p.content || ''
    if (p.extra !== undefined) out.extra = clone(p.extra)
    out.injection_trigger = Array.isArray(p.injection_trigger) ? p.injection_trigger.slice() : []
    out.forbid_overrides = !!p.forbid_overrides
    out.extension = !!p.extension
    return out
  }
  function thPromptBundle(native) {
    const po = arr(native.prompt_order).find(x => x && x.character_id === 100001) || { order: [] }
    const orders = arr(po.order)
    const orderMap = new Map(orders.map(o => [o.identifier, o.enabled !== false]))
    const all = arr(native.prompts).map(p => toTHPrompt(p, orderMap))
    const ids = orders.map(o => o.identifier)
    const used = [], unused = []
    for (const p of all) (ids.includes(p.id) ? used : unused).push(p)
    return { prompts: ids.map(id => used.find(p => p.id === id)).filter(Boolean), prompts_unused: unused }
  }
  function fromTHPrompt(p) {
    const id = p.id
    const ph = PH.has(id), sys = SYS.has(id)
    const out = {
      identifier: id,
      name: p.name || 'unnamed',
      enabled: p.enabled !== undefined ? !!p.enabled : true,
      role: p.role || 'system',
      system_prompt: sys || ph,
      marker: ph,
      forbid_overrides: p.forbid_overrides !== undefined ? !!p.forbid_overrides : false,
    }
    if (!sys && id !== 'dialogueExamples' && id !== 'chatHistory') {
      const inChat = !!(p.position && p.position.type === 'in_chat')
      out.injection_position = inChat ? 1 : 0
      out.injection_depth = (p.position && Number.isFinite(+p.position.depth)) ? +p.position.depth : 4
      out.injection_order = (p.position && Number.isFinite(+p.position.order)) ? +p.position.order : 100
    }
    if (!ph) out.content = p.content != null ? String(p.content) : ''
    if (p.extra !== undefined) out.extra = clone(p.extra)
    if (Array.isArray(p.injection_trigger)) out.injection_trigger = p.injection_trigger.slice()
    if (p.extension !== undefined) out.extension = !!p.extension
    return out
  }
  function buildPromptBundle(thPreset) {
    const seen = new Set()
    const mapOne = p => {
      if (!p || typeof p !== 'object') return null
      let id = p.id || uuid()
      if (seen.has(id)) {
        if (PH.has(id) || SYS.has(id)) throw new Error('修改后的预设里存在重复的系统/占位提示词：' + id)
        do { id = uuid() } while (seen.has(id))
      }
      seen.add(id)
      return fromTHPrompt({ ...p, id })
    }
    const used = arr(thPreset.prompts).map(mapOne).filter(Boolean)
    const unused = arr(thPreset.prompts_unused).map(mapOne).filter(Boolean)
    return {
      prompts: [...used, ...unused],
      prompt_order: [{ character_id: 100001, order: used.map(p => ({ identifier: p.identifier, enabled: p.enabled !== false })) }],
    }
  }

  function pickVal(native, selFile, ...keys) {
    for (const k of keys) { if (native[k] !== undefined) return native[k]; if (selFile && selFile[k] !== undefined) return selFile[k] }
    return undefined
  }
  async function thSettings(native, inUse, selFile) {
    await oaiReady
    const map = oaiMod && oaiMod.settingsToUpdate
    const g = (...ks) => pickVal(native, selFile, ...ks)
    const inline = g('media_inlining', 'image_inlining'), quality = g('inline_image_quality')
    const s = {
      max_context: numv(g('openai_max_context')),
      max_completion_tokens: numv(g('openai_max_tokens')),
      reply_count: numv(g('n')),
      should_stream: boolv(g('stream_openai')),
      temperature: numv(g('temp_openai', 'temperature')),
      frequency_penalty: numv(g('freq_pen_openai', 'frequency_penalty')),
      presence_penalty: numv(g('pres_pen_openai', 'presence_penalty')),
      top_p: numv(g('top_p_openai', 'top_p')),
      repetition_penalty: numv(g('repetition_penalty_openai', 'repetition_penalty')),
      min_p: numv(g('min_p_openai', 'min_p')),
      top_k: numv(g('top_k_openai', 'top_k')),
      top_a: numv(g('top_a_openai', 'top_a')),
      seed: numv(g('seed')),
      squash_system_messages: boolv(g('squash_system_messages')),
      reasoning_effort: g('reasoning_effort') === undefined ? undefined : String(g('reasoning_effort')),
      request_thoughts: boolv(g('show_thoughts')),
      request_images: boolv(g('request_images')),
      enable_function_calling: boolv(g('function_calling')),
      enable_web_search: boolv(g('enable_web_search')),
      allow_sending_images: inline === undefined ? 'disabled' : (inline ? (quality === undefined ? 'auto' : String(quality)) : 'disabled'),
      allow_sending_videos: boolv(g('video_inlining')),
      character_name_prefix: NAMES_TO[String(g('names_behavior'))] || 'none',
      wrap_user_messages_in_quotes: boolv(g('wrap_in_quotes')),
    }
    // 同时保留原生预设格式的字段，复制预设时连连接设置等一起带上
    if (map) {
      for (const [fileKey, def] of Object.entries(map)) {
        if (fileKey === 'prompts' || fileKey === 'prompt_order' || fileKey === 'extensions') continue
        const liveKey = def[1]
        if (inUse) {
          if (native[liveKey] !== undefined) s[fileKey] = clone(native[liveKey])
          else if (selFile && selFile[fileKey] !== undefined) s[fileKey] = clone(selFile[fileKey])
        } else if (native[fileKey] !== undefined) s[fileKey] = clone(native[fileKey])
      }
    }
    return s
  }
  async function applySettings(s, target, inUse) {
    if (!isObj(s)) return
    await oaiReady
    const map = oaiMod && oaiMod.settingsToUpdate
    const put = (k, v) => { if (v !== undefined) target[k] = v }
    const n = v => numv(v)
    put('openai_max_context', n(s.max_context)); put('openai_max_tokens', n(s.max_completion_tokens)); put('n', n(s.reply_count))
    if (s.should_stream !== undefined) put('stream_openai', !!s.should_stream)
    put(inUse ? 'temp_openai' : 'temperature', n(s.temperature))
    put(inUse ? 'freq_pen_openai' : 'frequency_penalty', n(s.frequency_penalty))
    put(inUse ? 'pres_pen_openai' : 'presence_penalty', n(s.presence_penalty))
    put(inUse ? 'top_p_openai' : 'top_p', n(s.top_p))
    put(inUse ? 'repetition_penalty_openai' : 'repetition_penalty', n(s.repetition_penalty))
    put(inUse ? 'min_p_openai' : 'min_p', n(s.min_p))
    put(inUse ? 'top_k_openai' : 'top_k', n(s.top_k))
    put(inUse ? 'top_a_openai' : 'top_a', n(s.top_a))
    put('seed', n(s.seed))
    if (s.squash_system_messages !== undefined) put('squash_system_messages', !!s.squash_system_messages)
    put('reasoning_effort', s.reasoning_effort === undefined ? undefined : String(s.reasoning_effort))
    if (s.request_thoughts !== undefined) put('show_thoughts', !!s.request_thoughts)
    if (s.request_images !== undefined) put('request_images', !!s.request_images)
    if (s.enable_function_calling !== undefined) put('function_calling', !!s.enable_function_calling)
    if (s.enable_web_search !== undefined) put('enable_web_search', !!s.enable_web_search)
    if (s.allow_sending_images !== undefined) {
      const on = s.allow_sending_images !== 'disabled'
      const quality = s.allow_sending_images === 'disabled' ? 'auto' : String(s.allow_sending_images)
      put('media_inlining', on); put('inline_image_quality', quality)
      if (!inUse) put('image_inlining', on)
    }
    if (!inUse && s.allow_sending_videos !== undefined) put('video_inlining', !!s.allow_sending_videos)
    if (s.character_name_prefix !== undefined) { const nb = NAMES_FROM[s.character_name_prefix]; if (nb !== undefined) put('names_behavior', nb) }
    if (!inUse && s.wrap_user_messages_in_quotes !== undefined) put('wrap_in_quotes', !!s.wrap_user_messages_in_quotes)
    if (map) {
      for (const [fileKey, def] of Object.entries(map)) {
        if (fileKey === 'prompts' || fileKey === 'prompt_order' || fileKey === 'extensions') continue
        if (!Object.prototype.hasOwnProperty.call(s, fileKey)) continue
        const v = s[fileKey]; if (v === undefined) continue
        target[inUse ? def[1] : fileKey] = clone(v)
      }
    }
  }
  function renderLive() {
    try { if (oaiMod && oaiMod.promptManager && typeof oaiMod.promptManager.render === 'function') oaiMod.promptManager.render(false) } catch (e) {}
  }
  async function applyPreset(thPreset, target, inUse) {
    await applySettings(thPreset && thPreset.settings, target, inUse)
    const b = buildPromptBundle(thPreset || {})
    target.prompts = b.prompts
    target.prompt_order = b.prompt_order
    if (thPreset && thPreset.extensions !== undefined) target.extensions = clone(thPreset.extensions)
  }
  async function getPreset(name) {
    const c = ctx(); if (!c) throw new Error('没连上酒馆')
    const inUse = name === 'in_use'
    const pm = pmOf()
    let native = null, selFile = null
    if (inUse) {
      native = c.chatCompletionSettings
      const sn = getLoadedPresetName()
      if (sn) selFile = findFilePreset(pm, sn)
    } else native = findFilePreset(pm, name)
    if (!native) throw new Error("预设 '" + name + "' 不存在")
    const b = thPromptBundle(native)
    const extensions = native.extensions ? clone(native.extensions) : {}
    const settings = await thSettings(native, inUse, selFile)
    return { settings, prompts: b.prompts, prompts_unused: b.prompts_unused, extensions }
  }
  async function loadPreset(name) {
    const pm = pmOf(); if (!pm) return false
    let value
    try { value = pm.findPreset(name) } catch (e) { return false }
    if (value === undefined || value === null || value === '') return false
    await pm.selectPreset(value)
    return true
  }
  async function createPreset(name, preset) {
    const pm = pmOf(), c = ctx(); if (!pm || !c) return false
    if (!name) return false
    if (getPresetNames().includes(name)) return false
    let base = null
    try { base = clone(findFilePreset(pm, getLoadedPresetName())) } catch (e) {}
    if (!isObj(base)) base = {}
    await applyPreset(preset || {}, base, false)
    const list = filePresets(pm)
    list.presets.push(base)
    const idx = list.presets.length - 1
    if (Array.isArray(list.preset_names)) list.preset_names.push(name)
    else if (isObj(list.preset_names)) list.preset_names[name] = idx
    try {
      const sel = pm.select && pm.select[0] ? pm.select[0] : pm.select
      if (sel && sel.appendChild) { const o = D.createElement('option'); o.value = String(idx); o.textContent = name; sel.appendChild(o) }
    } catch (e) {}
    await pm.savePreset(name, base, { skipUpdate: true })
    return true
  }
  async function replacePreset(name, preset, options) {
    const pm = pmOf(), c = ctx(); if (!pm || !c) throw new Error('没找到酒馆的预设管理器')
    if (name === 'in_use') {
      const live = c.chatCompletionSettings
      if (!live) throw new Error('没读到当前预设设置')
      await applyPreset(preset, live, true)
      if (typeof c.saveSettingsDebounced === 'function') c.saveSettingsDebounced()
      renderLive()
      return
    }
    if (!getPresetNames().includes(name)) throw new Error("预设 '" + name + "' 不存在")
    const target = findFilePreset(pm, name)
    if (!target) throw new Error("预设 '" + name + "' 不存在")
    await applyPreset(preset, target, false)
    await pm.savePreset(name, target, { skipUpdate: true })
  }
  async function deletePreset(name) {
    const pm = pmOf(); if (!pm) return false
    if (name === 'in_use') return false
    const r = await pm.deletePreset(name)
    return !!r
  }
  async function renamePreset(from, to) {
    if (!from || !to || from === to) return false
    const names = getPresetNames()
    if (!names.includes(from) || names.includes(to)) return false
    const p = await getPreset(from)
    const ok = await createPreset(to, p)
    if (!ok) return false
    await deletePreset(from)
    return true
  }

  // ==================== 世界书 ====================
  const POS_TO = { 0: 'before_character_definition', 1: 'after_character_definition', 2: 'before_author_note', 3: 'after_author_note', 4: 'at_depth', 5: 'before_example_messages', 6: 'after_example_messages', 7: 'outlet' }
  const POS_FROM = { before_character_definition: 0, after_character_definition: 1, before_author_note: 2, after_author_note: 3, at_depth: 4, before_example_messages: 5, after_example_messages: 6, outlet: 7 }
  const ROLE_TO = { 0: 'system', 1: 'user', 2: 'assistant' }
  const ROLE_FROM = { system: 0, user: 1, assistant: 2 }
  const LOGIC_TO = { 0: 'and_any', 1: 'not_all', 2: 'not_any', 3: 'and_all' }
  const LOGIC_FROM = { and_any: 0, not_all: 1, not_any: 2, and_all: 3 }
  const IMPLICIT = {
    addMemo: true, matchPersonaDescription: false, matchCharacterDescription: false, matchCharacterPersonality: false,
    matchCharacterDepthPrompt: false, matchScenario: false, matchCreatorNotes: false, group: '', groupOverride: false,
    groupWeight: 100, caseSensitive: null, matchWholeWords: null, useGroupScoring: null, automationId: '',
    ignoreBudget: false, outletName: '', triggers: [], characterFilter: { isExclude: false, names: [], tags: [] },
  }
  const isBinding = e => !!(e && e.extra && typeof e.extra === 'object' && Object.prototype.hasOwnProperty.call(e.extra, 'tavern_helper'))
  const ensureWi = async () => { if (!wiMod) await wiReady; return wiMod }

  function getWorldbookNames() {
    const c = ctx()
    try { if (c && typeof c.getWorldInfoNames === 'function') { const l = c.getWorldInfoNames(); if (Array.isArray(l)) return l.slice() } } catch (e) {}
    if (wiMod && Array.isArray(wiMod.world_names)) return wiMod.world_names.slice()
    return []
  }
  function getGlobalWorldbookNames() {
    if (wiMod && wiMod.world_info) return arr(wiMod.world_info.globalSelect).slice()
    try { return [...D.querySelectorAll('#world_info option:checked')].map(o => (o.textContent || '').trim()).filter(Boolean) } catch (e) { return [] }
  }
  function getCharWorldbookNames(name) {
    const c = ctx(); const out = { primary: null, additional: [] }
    if (!c) return out
    const chars = arr(c.characters)
    let ch = null
    if (name === 'current') {
      const id = c.characterId
      if (id !== undefined && id !== null && id !== '') ch = chars[Number(id)] || null
    } else {
      const low = String(name || '').toLowerCase()
      ch = chars.find(x => x && ((x.name || '').toLowerCase() === low || (x.avatar || '').toLowerCase() === low)) || null
    }
    if (!ch) return out
    out.primary = (ch.data && ch.data.extensions && ch.data.extensions.world) || null
    try {
      const base = String(ch.avatar || '').replace(/\.[^/.]+$/, '')
      const lore = (wiMod && wiMod.world_info && arr(wiMod.world_info.charLore)) || []
      const hit = lore.find(x => x && x.name === base)
      if (hit && Array.isArray(hit.extraBooks)) out.additional = hit.extraBooks.slice()
    } catch (e) {}
    return out
  }
  function getChatWorldbookName() {
    const c = ctx(); if (!c) return null
    const x = c.chatMetadata && c.chatMetadata.world_info
    return (x && getWorldbookNames().includes(x)) ? x : null
  }
  async function rebindGlobalWorldbooks(list) {
    const m = await ensureWi()
    if (!m) throw new Error('没加载到酒馆的世界书模块')
    const want = arr(list).map(String)
    const names = Array.isArray(m.world_names) ? m.world_names.slice() : getWorldbookNames()
    const wantSet = new Set(want)
    try {
      const sel = D.querySelector('#world_info')
      if (sel) {
        for (const o of [...sel.options]) if (o.value !== '') o.remove()
        names.forEach((item, i) => { const o = D.createElement('option'); o.value = String(i); o.textContent = item; o.selected = wantSet.has(item); sel.appendChild(o) })
      }
    } catch (e) {}
    try { m.selected_world_info.length = 0; m.selected_world_info.push(...want) } catch (e) {}
    try { if (m.world_info) m.world_info.globalSelect = m.selected_world_info } catch (e) {}
    const c = ctx(); if (c && typeof c.saveSettingsDebounced === 'function') c.saveSettingsDebounced()
  }
  function toTHEntry(e) {
    const keys = s => (Array.isArray(s) ? s.slice() : [])
    const sec = e.keysecondary
    const out = {
      uid: e.uid,
      name: e.comment || '',
      enabled: !e.disable,
      strategy: {
        type: e.constant ? 'constant' : e.vectorized ? 'vectorized' : 'selective',
        keys: keys(e.key),
        keys_secondary: { logic: LOGIC_TO[e.selectiveLogic] || 'and_any', keys: keys(sec) },
        scan_depth: e.scanDepth == null ? 'same_as_global' : e.scanDepth,
      },
      position: { type: POS_TO[e.position] || 'at_depth', role: ROLE_TO[e.role == null ? 0 : e.role] || 'system', depth: e.depth, order: e.order },
      content: e.content || '',
      probability: e.useProbability ? e.probability : 100,
      recursion: {
        prevent_incoming: !!e.excludeRecursion,
        prevent_outgoing: !!e.preventRecursion,
        delay_until: (typeof e.delayUntilRecursion === 'number' && e.delayUntilRecursion > 0) ? e.delayUntilRecursion : null,
      },
      effect: {
        sticky: (typeof e.sticky === 'number' && e.sticky > 0) ? e.sticky : null,
        cooldown: (typeof e.cooldown === 'number' && e.cooldown > 0) ? e.cooldown : null,
        delay: (typeof e.delay === 'number' && e.delay > 0) ? e.delay : null,
      },
    }
    for (const k of Object.keys(IMPLICIT)) if (e[k] !== undefined) out[k] = clone(e[k])
    if (e.extra !== undefined) out.extra = clone(e.extra)
    if (e.extensions !== undefined) out.extensions = clone(e.extensions)
    return out
  }
  function fromTHEntry(e, index) {
    const strat = e.strategy || {}, pos = e.position || {}, sec = strat.keys_secondary || {}, rec = e.recursion || {}, eff = e.effect || {}
    const out = {
      ...clone(IMPLICIT),
      uid: e.uid,
      displayIndex: index,
      comment: e.name || '',
      disable: e.enabled === false,
      constant: strat.type === 'constant',
      selective: strat.type === 'selective',
      key: arr(strat.keys).map(String),
      selectiveLogic: LOGIC_FROM[sec.logic] !== undefined ? LOGIC_FROM[sec.logic] : 0,
      keysecondary: arr(sec.keys).map(String),
      scanDepth: strat.scan_depth === 'same_as_global' ? null : (strat.scan_depth !== undefined ? strat.scan_depth : null),
      vectorized: strat.type === 'vectorized',
      position: POS_FROM[pos.type] !== undefined ? POS_FROM[pos.type] : 4,
      role: ROLE_FROM[pos.role] !== undefined ? ROLE_FROM[pos.role] : 0,
      depth: pos.depth !== undefined ? pos.depth : 4,
      order: pos.order !== undefined ? pos.order : 100,
      content: e.content || '',
      useProbability: true,
      probability: e.probability !== undefined ? e.probability : 100,
      excludeRecursion: !!rec.prevent_incoming,
      preventRecursion: !!rec.prevent_outgoing,
      delayUntilRecursion: rec.delay_until !== undefined ? rec.delay_until : false,
      sticky: eff.sticky !== undefined ? eff.sticky : null,
      cooldown: eff.cooldown !== undefined ? eff.cooldown : null,
      delay: eff.delay !== undefined ? eff.delay : null,
    }
    for (const k of Object.keys(IMPLICIT)) if (e[k] !== undefined) out[k] = clone(e[k])
    if (e.extra !== undefined) out.extra = clone(e.extra)
    if (e.extensions !== undefined) out.extensions = clone(e.extensions)
    return out
  }
  async function getWorldbook(name) {
    const c = ctx(); if (!c) throw new Error('没连上酒馆')
    if (!getWorldbookNames().includes(name)) throw new Error("未能找到世界书 '" + name + "'")
    const data = await c.loadWorldInfo(name)
    const raw = (data && data.entries) || {}
    const list = Object.values(raw).sort((a, b) => ((+a.displayIndex) || 0) - ((+b.displayIndex) || 0))
    const out = []
    for (const e of list) { if (isBinding(e)) continue; out.push(toTHEntry(e)) }
    return out
  }
  async function replaceWorldbook(name, list, options) {
    const c = ctx(); if (!c) throw new Error('没连上酒馆')
    if (!getWorldbookNames().includes(name)) throw new Error("未能找到世界书 '" + name + "'")
    let raw = null
    try { raw = await c.loadWorldInfo(name) } catch (e) {}
    const rawEntries = (raw && raw.entries) || {}
    const bindings = Object.values(rawEntries).filter(isBinding)
    const used = new Set(), max = { v: -1 }
    for (const b of bindings) { const n = +b.uid; if (Number.isFinite(n)) max.v = Math.max(max.v, n); used.add(String(b.uid)) }
    const items = arr(list)
    for (const e of items) { const n = +e.uid; if (Number.isFinite(n)) max.v = Math.max(max.v, n) }
    const entries = {}
    for (const b of bindings) entries[String(b.uid)] = { ...clone(b), displayIndex: items.length }
    const seen = new Set()
    for (let i = 0; i < items.length; i++) {
      let uid = +items[i].uid
      if (!Number.isFinite(uid) || seen.has(uid) || used.has(String(uid))) { do { max.v += 1 } while (used.has(String(max.v)) || seen.has(max.v)); uid = max.v }
      seen.add(uid); used.add(String(uid))
      entries[String(uid)] = fromTHEntry({ ...items[i], uid }, i)
    }
    // 直接写服务器，等保存完成再返回（酒馆默认是防抖保存，保存失败也不会抛错）
    await c.saveWorldInfo(name, { entries }, true)
    try {
      const render = options && options.render
      if (render === 'immediate') { if (typeof c.reloadWorldInfoEditor === 'function') c.reloadWorldInfoEditor(name) }
      else if (render === 'debounced') { setTimeout(() => { try { if (typeof c.reloadWorldInfoEditor === 'function') c.reloadWorldInfoEditor(name) } catch (e) {} }, 1000) }
    } catch (e) {}
  }
  async function createWorldbook(name, list) {
    const m = await ensureWi()
    if (!m) throw new Error('没加载到酒馆的世界书模块')
    if (getWorldbookNames().includes(name)) return false
    const ok = await m.createNewWorldInfo(name, { interactive: false })
    if (!ok) return false
    if (arr(list).length) await replaceWorldbook(name, list)
    return true
  }
  async function deleteWorldbook(name) {
    const m = await ensureWi()
    if (!m) throw new Error('没加载到酒馆的世界书模块')
    return await m.deleteWorldInfo(name)
  }

  W.__moliTH = {
    getPresetNames, getLoadedPresetName, getPreset, loadPreset, createPreset, replacePreset, deletePreset, renamePreset,
    getWorldbookNames, getGlobalWorldbookNames, getCharWorldbookNames, getChatWorldbookName, rebindGlobalWorldbooks,
    getWorldbook, replaceWorldbook, createWorldbook, deleteWorldbook,
  }
})()


/* ==================== 右侧边栏（原测试0.16） ==================== */
/* 右侧边栏（整合版） */
;(function () {
  const W = (window.parent && window.parent !== window) ? window.parent : window
  const D = W.document, root = D.documentElement
  // 旧的几个脚本还开着时先关掉，免得同一个页面出现两份
  for (const k of ['__ts', '__tsSide', '__tsP2', '__tsP3', '__tsP4', '__tsP5', '__tsAqs']) { try { if (W[k]) W[k].destroy() } catch (e) {} }

  // ==================== 1. 基础 ====================
  // ---------- 1.1 通用工具 ----------
  const ctx = () => (W.SillyTavern && W.SillyTavern.getContext) ? W.SillyTavern.getContext() : null
  const $ = (s, el) => (el || D).querySelector(s)
  const $$ = (s, el) => [...(el || D).querySelectorAll(s)]
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&#34;', "'": '&#39;' }[c]))
  const toast = (t, k, o) => { if (W.toastr) W.toastr[k || 'info'](t, '', o) }
  const why = e => String((e && e.message) || e).slice(0, 120)
  const tx = el => (el && el.textContent || '').replace(/\s+/g, ' ').trim()
  const nrm = s => String(s || '').toLowerCase().replace(/[\s\-_·.()（）\[\]【】]/g, '')
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const R = Math.random
  const uid = () => (W.crypto && W.crypto.randomUUID) ? W.crypto.randomUUID() : 'ts' + Date.now().toString(36) + R().toString(36).slice(2, 8)
  const clone = o => JSON.parse(JSON.stringify(o))
  const isOn = el => !!(el && el.classList.contains('on'))
  const setVar = (k, v) => { if (root.style.getPropertyValue(k) !== v) root.style.setProperty(k, v) }
  // 打字守卫（2026-12-20 二改）：焦点在发送输入框里时，任何重排/重挂输入区、重建侧边栏、写根 CSS 变量的活都先攒着，
  // 等失焦后再做。tt 的 WebView 里打字时动输入区祖先节点或整页重排会把键盘收掉，重复点十几次才恢复。
  const typingInSend = () => { const a = D.activeElement; return !!(a && (a.id === 'send_textarea' || (a.closest && a.closest('#send_form') && /^(TEXTAREA|INPUT)$/.test(a.tagName)))) }
  const afterTypingQ = new Set()
  let afterTypingBound = false
  const afterTyping = fn => {
    afterTypingQ.add(fn)
    if (afterTypingBound) return
    afterTypingBound = true
    D.addEventListener('focusout', () => setTimeout(() => {
      if (typingInSend()) return
      const fns = [...afterTypingQ]; afterTypingQ.clear()
      fns.forEach(f => { try { f() } catch (e) {} })
    }, 60), true)
  }
  const offs = []
  const on = (t, type, fn, opt) => { t.addEventListener(type, fn, opt); offs.push(() => t.removeEventListener(type, fn, opt)) }
  // 元素看不看得见：酒馆用 displayNone 类、行内 display:none 或者 hidden 来隐藏按钮
  const shown = el => !!el && !el.hidden && !el.classList.contains('displayNone') && el.style.display !== 'none' && W.getComputedStyle(el).display !== 'none'
  const hdrs = () => ctx().getRequestHeaders()
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: hdrs(), body: JSON.stringify(body) })
    if (!r.ok) throw new Error(url + ' 返回 ' + r.status)
    return r
  }
  // 上传文件：去掉 JSON 的 Content-Type，让浏览器自己填
  async function postForm(url, fd) {
    const h = Object.assign({}, hdrs()); delete h['Content-Type']; delete h['content-type']
    const r = await fetch(url, { method: 'POST', headers: h, body: fd })
    if (!r.ok) throw new Error(url + ' 返回 ' + r.status)
    return r
  }
  // 借用酒馆自己已经加载的模块，拿到的是同一份数据
  const stMod = name => { try { return W.eval(`import(${JSON.stringify(new W.URL('scripts/' + name, D.baseURI).href)})`) } catch (e) { return Promise.reject(e) } }
  const slash = cmd => ctx().executeSlashCommandsWithOptions(cmd, { showOutput: false })
  // 触发酒馆控件的事件：酒馆用 jQuery 绑定的处理函数也能收到
  function trig(el, ev) {
    const jq = W.jQuery
    if (typeof jq === 'function') jq(el).trigger(ev); else el.dispatchEvent(new W.Event(ev, { bubbles: true }))
  }
  // 下载一个 json 文件
  function dl(name, obj) {
    const a = D.createElement('a'), u = W.URL.createObjectURL(new W.Blob([JSON.stringify(obj, null, 4)], { type: 'application/json' }))
    a.href = u; a.download = name + '.json'; D.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => W.URL.revokeObjectURL(u), 1000)
  }
  async function tokens(t) {
    try { const c = ctx(); return typeof c.getTokenCountAsync === 'function' ? await c.getTokenCountAsync(t || '') : c.getTokenCount(t || '') } catch (e) { return null }
  }

  // ---------- 1.2 设置：存放位置和以前的 5 个脚本一样，换成整合版后设置都还在 ----------
  function store(key, init) {
    return () => {
      const c = ctx(), e = c ? c.extensionSettings : {}
      if (!e[key] || typeof e[key] !== 'object') e[key] = {}
      if (init) init(e[key])
      return e[key]
    }
  }
  const obj = (s, k) => { if (!s[k] || typeof s[k] !== 'object' || Array.isArray(s[k])) s[k] = {} }
  const arr = (s, k) => { if (!Array.isArray(s[k])) s[k] = [] }
  // 侧边栏、配色方案、角色和用户、API
  const S = store('tsSide')
  // 侧边栏美化
  const SF = store('tsSideFx', s => {
    for (const [k, v] of [['blur', 10], ['bright', 85], ['shade', 35], ['brush', 16]]) if (!isFinite(+s[k])) s[k] = v
    if (s.drops === undefined) s.drops = true
    if (s.wipeOn === undefined) s.wipeOn = true
    if (s.wipe !== undefined && !Array.isArray(s.wipe)) delete s.wipe
  })
  // 格式、主题设置、背景、扩展
  const P2 = store('tsP2', s => { obj(s, 'lite'); obj(s, 'tpin'); arr(s, 'extOrd'); obj(s, 'extHide') })
  // 预设：置顶、标签、分组开关关掉之前的状态、旧版本地分组
  const P3 = store('tsP3', s => { for (const k of ['pin', 'ptags', 'gpow', 'groups']) obj(s, k); if (!Array.isArray(s.tags)) s.tags = ['claude', 'gemini', '国模'] })
  // 世界书：置顶、排序、分组、条目的显示顺序
  const P4 = store('tsP4', s => { for (const k of ['pin', 'groups', 'ord']) obj(s, k); if (s.sort !== -1) s.sort = 1 })
  // 聊天：首页置顶、加号栏的顺序和隐藏、翻页方式
  const P5 = store('tsP5', s => { obj(s, 'pin'); arr(s, 'padOrd'); obj(s, 'padHide') })
  // 每次保存设置时，顺便更新加载页（第 16 章）
  const save = () => { const c = ctx(); if (c && c.saveSettingsDebounced) c.saveSettingsDebounced(); ldSoon() }
  const isNight = () => S().night !== false
  // 页面当前显示的日夜（编辑方案预览时可能和设置不同）
  const nightNow = () => root.classList.contains('ts-night')
  const isOpen = () => root.classList.contains('ts-open')

  // ---------- 1.3 图标 ----------
  const MENU_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>'
  const X_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  const UP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>'
  const DN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
  const SET_ICO = '<i class="ts-ico fa-solid fa-sliders"></i>'
  const FX_ICO = '<i class="ts-ico fa-solid fa-rainbow"></i>'
  const THEME_ICO = '<i class="ts-ico fa-solid fa-palette"></i>'
  // 日月、眼睛、触碰：实心剪影。图形画在 <g> 上，加载页（第 16 章）拆出 <g> 也能直接用
  const SOLID = body => `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor" stroke="currentColor" stroke-width="0" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`
  const SUN = SOLID('<circle cx="12" cy="12" r="4.6"/><path fill="none" stroke-width="2.2" d="M12 2.6v2M12 19.4v2M2.6 12h2M19.4 12h2M5.4 5.4l1.4 1.4M17.2 17.2l1.4 1.4M5.4 18.6l1.4-1.4M17.2 6.8l1.4-1.4"/>')
  const MOON = SOLID('<path d="M20.5 14.6A8.6 8.6 0 1 1 9.4 3.5a7 7 0 0 0 11.1 11.1Z"/>')
  const EYE = open => SOLID(open
    ? '<path fill-rule="evenodd" d="M12 5C6.5 5 2.7 9.6 1.6 11.4a1.2 1.2 0 0 0 0 1.2C2.7 14.4 6.5 19 12 19s9.3-4.6 10.4-6.4a1.2 1.2 0 0 0 0-1.2C21.3 9.6 17.5 5 12 5Zm0 3.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Z"/><circle cx="12" cy="12" r="1.9"/>'
    : '<path d="M2 10.2c2.4 3.6 5.8 5.8 10 5.8s7.6-2.2 10-5.8c-1.6 4.6-5.4 7.6-10 7.6S3.6 14.8 2 10.2Z"/><path fill="none" stroke-width="1.8" d="M5 15.2 3.6 17.4M9 17l-.6 2.6M15 17l.6 2.6M19 15.2l1.4 2.2"/>')
  const HAND = SOLID('<rect x="8.6" y="1.8" width="3.6" height="12" rx="1.8"/><rect x="12.4" y="7.6" width="3.2" height="7" rx="1.6"/><rect x="15.8" y="8.8" width="3.2" height="6.4" rx="1.6"/>' +
    '<path d="M8.6 11.2H19v4.6a6.2 6.2 0 0 1-6.2 6.2h-1.2a6.2 6.2 0 0 1-4.8-2.3l-2.7-3.4a1.7 1.7 0 0 1 2.6-2.2l1.9 1.8Z"/>')

  // ---------- 1.4 侧边栏条目和尺寸 ----------
  const ITEMS = {
    char:   { lab: '角色',   sel: ['#rightNavHolder', '#rightNavDrawerIcon', '#right-nav-panel'] },
    user:   { lab: '用户',   sel: ['#persona-management-button', '#PersonaManagement'] },
    api:    { lab: 'API',    sel: ['#sys-settings-button', '#API-status-top', '#rm_api_block'] },
    preset: { lab: '预设',   sel: ['#ai-config-button', '#leftNavDrawerIcon', '#left-nav-panel'] },
    wi:     { lab: '世界书', sel: ['#WI-SP-button', '#WorldInfo'] },
    ext:    { lab: '扩展',   sel: ['#extensions-settings-button', '#rm_extensions_block'] },
    fmt:    { lab: '格式',   sel: ['#advanced-formatting-button', '#AdvancedFormatting'] },
    bg:     { lab: '背景',   sel: ['#backgrounds-button', '#backgrounds-drawer-toggle', '#Backgrounds', '#logo_block'] },
    theme:  { lab: '主题',   sel: ['#user-settings-button', '#user-settings-block'] },
  }
  const G1 = ['char', 'user']
  const G2 = ['api', 'preset', 'wi', 'ext']
  const G3 = ['fmt', 'bg', 'theme', 'fx', 'set']
  const PRESET_SEL = { openai: '#settings_preset_openai', textgenerationwebui: '#settings_preset_textgenerationwebui', kobold: '#settings_preset', koboldhorde: '#settings_preset', novel: '#settings_preset_novel' }
  // 聊天界面尺寸：透明、模糊、文字、边距
  const SL = [['t', '透明', 0, 100, 1, '%'], ['b', '模糊', 0, 20, 1, 'px'], ['fs', '文字', 80, 140, 5, '%'], ['mx', '边距', 0, 40, 1, 'px']]
  const MES_DEF = { t: 80, b: 20, fs: 100, mx: 12 }
  // 其他界面尺寸：透明最多 70%，避免字叠字；边距加在基础值 --ts-pad 上面
  const POP_T_MAX = 70
  const SL_POP = [['t', '透明', 0, POP_T_MAX, 1, '%'], ['b', '模糊', 0, 40, 1, 'px'], ['fs', '文字', 80, 140, 5, '%'], ['mx', '边距', 0, 30, 1, 'px']]
  const POP_DEF = { t: 0, b: 20, fs: 100, mx: 0 }
  // 层级：侧边栏 4000，页面从 4100 开始一层层往上叠（盖住左上角的按钮），右上角的 × 在页面开着时放到 4400
  const Z_LAYER = 4100

  // ==================== 2. 样式 ====================
  const CSS = `
/* ===== 2.1 变量：日夜、字号、页边距、动画 ===== */
/* --ts-ic-on：主题色底上的图标颜色（加号、缝预设），夜晚黑色，白天白色 */
html.ts-night{--ts-card-rgb:0,0,0;--ts-edge-rgb:0,0,0;--ts-hover:rgba(255,255,255,.1);--ts-edge:rgba(255,255,255,.08);--ts-edge2:rgba(255,255,255,.15);
  --ts-shadow:rgba(0,0,0,.35);--ts-shadow3:rgba(0,0,0,.85);--ts-soft:rgba(255,255,255,.05);--ts-sel:rgba(85,85,85,.8);--ts-bad:#B2454A;--ts-ic-on:#000000;
  --SmartThemeShadowColor:rgba(0,0,0,.5)!important;--SmartThemeBorderColor:rgba(255,255,255,.1)!important;color-scheme:dark}
html.ts-day{--ts-card-rgb:255,255,255;--ts-edge-rgb:255,255,255;--ts-hover:rgba(0,0,0,.06);--ts-edge:rgba(0,0,0,.08);--ts-edge2:rgba(0,0,0,.12);
  --ts-shadow:rgba(0,0,0,.12);--ts-shadow3:rgba(0,0,0,.38);--ts-soft:rgba(0,0,0,.04);--ts-sel:rgba(180,180,180,.6);--ts-bad:#9C3B40;--ts-ic-on:#FFFFFF;
  --SmartThemeShadowColor:rgba(0,0,0,.12)!important;--SmartThemeBorderColor:rgba(0,0,0,.12)!important;color-scheme:light}
/* 页边距基础值 --ts-pad：所有页面的左右边距 = --ts-pad +「其他界面尺寸 → 边距」。在美化 CSS 里写 :root{--ts-pad:14px} 可以整体调
   字号：--ts-fz-t 大标题、--ts-fz-s 小标题、--ts-fz-i 普通文字、--ts-fz-n 小字；都跟着「其他界面尺寸 → 文字」一起缩放 */
:root{--ts-fade-h:40px;--ts-pad:10px;--ts-fz-t:18px;--ts-fz-s:15px;--ts-fz-i:14px;--ts-fz-n:12px}
html.ts-on body{--ts-pa:max(var(--ts-pop-a,1),.3);--ts-mx:calc(var(--ts-pad) + var(--ts-pop-mx,0px));
  --ts-ft:calc(var(--ts-fz-t) * var(--ts-pop-fs,1));--ts-fs:calc(var(--ts-fz-s) * var(--ts-pop-fs,1));--ts-fi:calc(var(--ts-fz-i) * var(--ts-pop-fs,1));--ts-fn:calc(var(--ts-fz-n) * var(--ts-pop-fs,1))}
/* 灰色小字：固定色号，夜晚浅灰、白天深灰 */
html.ts-night body :is(#ts-side,.tsw,#ts-cf,#tsm-pad,#tsm-home,#tsm-menu){--notes-text-secondary:#DEDEDE;--notes-text-tertiary:#C9C9C9;--ts-name:#E4E4E4;--ts-dash:rgba(222,222,222,.45)}
html.ts-day body :is(#ts-side,.tsw,#ts-cf,#tsm-pad,#tsm-home,#tsm-menu){--notes-text-secondary:#2B2B2B;--notes-text-tertiary:#424242;--ts-name:#262626;--ts-dash:rgba(43,43,43,.4)}
@keyframes tsDown{from{transform:translateY(-102%)}to{transform:none}}
@keyframes tsUp{from{transform:none}to{transform:translateY(-102%)}}
@keyframes tsSpin{from{transform:rotate(-360deg)}to{transform:none}}
@keyframes tsBlink{0%,100%{transform:none}50%{transform:scaleY(.1)}}
@keyframes tsPop{0%,100%{transform:none}45%{transform:scale(1.3)}}
@keyframes tsTurn{from{transform:rotate(0)}to{transform:rotate(180deg)}}
@keyframes tsSideOut{from{translate:0 0}to{translate:calc(100% + 90px) 0}}
@keyframes tsFade{from{opacity:0;transform:scale(.92)}to{opacity:1;transform:none}}
@keyframes tsIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
/* 日夜切换：整页从一种配色渐变成另一种 */
::view-transition-old(root),::view-transition-new(root){animation-duration:.45s;animation-timing-function:ease}
html.ts-morph *,html.ts-morph *::before,html.ts-morph *::after{transition:background-color .45s ease,color .45s ease,border-color .45s ease,fill .45s ease!important}
html body #toast-container{z-index:2147483000!important}

/* ===== 2.2 酒馆的顶栏和面板：去掉顶栏，面板从屏幕顶端推下来，盖在侧边栏上面 ===== */
html.ts-on #top-bar{display:none!important}
html.ts-on #top-settings-holder{height:0!important;min-height:0!important;padding:0!important;border:none!important;background:transparent!important;box-shadow:none!important;overflow:visible!important;z-index:4050!important}
html.ts-on #top-settings-holder>*>.drawer-toggle{display:none!important}
html.ts-on #top-settings-holder>.ts-hide{position:absolute!important;width:0!important;height:0!important;overflow:hidden!important;opacity:0!important;pointer-events:none!important}
html.ts-on #sheld{top:0!important;height:100dvh!important;max-height:100dvh!important;min-height:100dvh!important}
/* 修右边缝 ts-right-gap（2026-12-21 二改）：tt 聊天区右边一条约 14px 缝露出背景、左边贴边，换主题前就有、边距滑杆调 0 也盖不住。mod7 移动端强制聊天容器贴满视口宽度，她真机更新后缝还在；mod8 再隐藏 #chat 滚动条槽（截图里滚动条滑块就在缝里），代价是聊天区右边滚动条没了。桌面端居中聊天列和滚动条不动。同步时搜 ts-right-gap */
@media(max-width:1000px){html.ts-on #sheld{left:0!important;right:0!important;width:100%!important;max-width:100vw!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important}
html.ts-on body #chat{width:100%!important;max-width:100%!important;box-sizing:border-box!important;scrollbar-width:none!important;scrollbar-gutter:auto!important}
html.ts-on body #chat::-webkit-scrollbar{width:0!important;height:0!important;display:none!important}}
html.ts-on body #top-settings-holder .drawer-content{z-index:4050!important;top:0!important;bottom:auto!important;margin:0!important;height:auto!important;max-height:calc(100dvh - 20px)!important;
  padding:calc(env(safe-area-inset-top,0px) + 48px) var(--ts-mx) 0!important;background:rgba(var(--ts-bg-rgb),var(--ts-pa))!important;opacity:1!important;
  backdrop-filter:blur(var(--ts-pop-blur,0px))!important;-webkit-backdrop-filter:blur(var(--ts-pop-blur,0px))!important;
  border:none!important;border-radius:0 0 20px 20px!important;box-shadow:0 20px 48px -6px var(--ts-shadow3)!important;
  --mainFontSize:var(--ts-fi);font-size:var(--ts-fi)!important}
html.ts-on body #top-settings-holder .drawer-content:not(#left-nav-panel):not(#right-nav-panel){overflow-y:auto!important}
html.ts-on body #top-settings-holder :is(#left-nav-panel,#right-nav-panel){height:calc(100dvh - 20px)!important}
html.ts-on body #top-settings-holder :is(#left-nav-panel,#right-nav-panel):not(.pinnedOpen){position:fixed!important;left:0!important;right:0!important;
  width:var(--sheldWidth)!important;min-width:0!important;max-width:100vw!important;border-left:none!important;border-right:none!important}
html.ts-on body #top-settings-holder .drawer-content::after{content:'';display:block;position:sticky;bottom:0;left:0;right:0;flex:none;height:var(--ts-fade-h);
  margin:0 calc(-1 * var(--ts-mx));z-index:60;pointer-events:none;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  background:linear-gradient(0deg,rgba(var(--ts-bg-rgb),var(--ts-pa)),rgba(var(--ts-bg-rgb),0));
  -webkit-mask-image:linear-gradient(0deg,#000 35%,transparent);mask-image:linear-gradient(0deg,#000 35%,transparent)}
html.ts-on body #top-settings-holder :is(#left-nav-panel,#right-nav-panel)::after{position:absolute;margin:0}
html.ts-on body #top-settings-holder .drawer-content.openDrawer:not(.pinnedOpen){animation:tsDown .3s cubic-bezier(.2,.8,.2,1) both}
html.ts-on body #top-settings-holder .drawer-content.ts-closing{display:block!important;pointer-events:none!important;animation:tsUp .24s cubic-bezier(.4,0,1,1) both!important}

/* ===== 2.3 聊天区：边距、气泡透明度 / 模糊 / 字号、主题色、上下边缘的毛玻璃 ===== */
html.ts-on body #chat{position:relative;z-index:1;background-color:transparent!important;padding-top:calc(env(safe-area-inset-top,0px) + 54px)!important;padding-left:var(--ts-mes-mx,12px)!important;padding-right:var(--ts-mes-mx,12px)!important}
/* 气泡：和输入框一样，在原来的底色上叠一层淡淡的主题色，边框也是淡主题色 */
html.ts-on body #chat .mes{background:linear-gradient(rgba(var(--ts-accent-rgb,128,128,128),calc(var(--ts-mes-a,.2)*.5)),rgba(var(--ts-accent-rgb,128,128,128),calc(var(--ts-mes-a,.2)*.5))),rgba(var(--ts-bub-rgb,0,0,0),var(--ts-mes-a,.2))!important;
  backdrop-filter:blur(var(--ts-mes-blur,20px))!important;-webkit-backdrop-filter:blur(var(--ts-mes-blur,20px))!important;border-color:rgba(var(--ts-accent-rgb,128,128,128),calc(var(--ts-mes-a,.2)*1.4))!important}
html.ts-on body #chat .mes .mes_text{font-size:calc(15px * var(--ts-mes-fs,1))!important}
#ts-edge-t{position:absolute!important;left:0!important;right:0!important;z-index:29!important;pointer-events:none!important;backdrop-filter:blur(12px)!important;-webkit-backdrop-filter:blur(12px)!important}
#ts-edge-t{top:0!important;height:calc(env(safe-area-inset-top,0px) + 40px)!important;background:linear-gradient(180deg,rgba(var(--ts-edge-rgb,0,0,0),.35),rgba(var(--ts-edge-rgb,0,0,0),0))!important;
  -webkit-mask-image:linear-gradient(180deg,#000 0%,rgba(0,0,0,.85) 35%,rgba(0,0,0,.4) 70%,transparent 100%);mask-image:linear-gradient(180deg,#000 0%,rgba(0,0,0,.85) 35%,rgba(0,0,0,.4) 70%,transparent 100%)}
/* 底部雾化带已删（2026-12-20 二改）：底栏抬起后下面露出雾化背景。留隐藏兜底，清旧版残留节点。同步搜 ts-edge-b */
#ts-edge-b{display:none!important}
html.ts-on body #send_form{background:linear-gradient(rgba(var(--ts-accent-rgb,128,128,128),.10),rgba(var(--ts-accent-rgb,128,128,128),.10)),rgba(var(--ts-card-rgb),.4)!important;border-color:rgba(var(--ts-accent-rgb,128,128,128),.28)!important}
html.ts-on body :is(#leftSendForm i,#leftSendForm .fa-solid){color:var(--ts-accent)!important;opacity:1!important}
html.ts-on .menu_button:is(.fa-floppy-disk,.fa-save,.fa-key),html.ts-on :is(.api_button,.manage-api-keys){background:var(--ts-accent)!important;border-color:var(--ts-accent)!important;color:var(--ts-on-accent)!important}
html.ts-on .fa-toggle-on{color:var(--ts-accent)!important}
html.ts-on :is(.avatar-container.selected,.list-group-item.active,.select2-container .select2-selection__choice){background:var(--ts-accent-soft)!important;border-color:var(--ts-accent)!important}

/* ===== 2.4 用角色卡图片做聊天背景；酒馆角色列表的大图模式 ===== */
html.ts-cardbg #bg1,html.ts-cardbg #bg_custom{background-image:var(--ts-cardbg)!important;background-size:cover!important;background-position:var(--ts-cbp,center)!important;background-repeat:no-repeat!important;
  transform:scale(var(--ts-cbz,1))!important;transform-origin:var(--ts-cbp,center)!important;filter:var(--ts-cbf,none)!important}
html.ts-cgrid body #rm_print_characters_block{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:16px 10px!important;align-content:start!important;align-items:start!important}
html.ts-cgrid body #rm_print_characters_block>:not(.character_select):not(.group_select){grid-column:1/-1}
html.ts-cgrid body #rm_print_characters_block :is(.character_select,.group_select){display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:6px!important;
  width:auto!important;min-width:0!important;max-width:none!important;height:auto!important;margin:0!important;padding:0!important;border:none!important;outline:none!important;background:transparent!important;box-shadow:none!important;opacity:1!important}
html.ts-cgrid body #rm_print_characters_block :is(.character_select,.group_select) .avatar{flex:none!important;width:100%!important;height:auto!important;min-width:0!important;max-width:none!important;
  aspect-ratio:2/3;margin:0!important;padding:0!important;border:none!important;border-radius:14px!important;overflow:hidden!important;box-shadow:none!important;background:var(--notes-bg-tertiary)!important}
html.ts-cgrid body #rm_print_characters_block :is(.character_select,.group_select) .avatar img{width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;object-fit:cover!important;border:none!important;border-radius:14px!important;box-shadow:none!important}
html.ts-cgrid body #rm_print_characters_block :is(.character_select,.group_select)>:not(.avatar){width:100%!important;min-width:0!important;max-width:none!important;margin:0!important;padding:0!important;display:flex!important;justify-content:center!important;text-align:center!important}
html.ts-cgrid body #rm_print_characters_block :is(.ch_name,.group_name){display:block!important;max-width:100%!important;overflow:hidden!important;text-overflow:ellipsis!important;white-space:nowrap!important;text-align:center!important;font-size:13px!important;font-weight:600!important;color:var(--ts-text2)!important}
html.ts-cgrid body #rm_print_characters_block :is(.ch_description,.group_select_block_list,.tags,.ch_additional_info,.character_version,.ch_fav_icon,.group_fav_icon,small){display:none!important}

/* ===== 2.5 右上角的圆形按钮、回顶 / 回底 ===== */
#ts-btn,body.no-blur #ts-btn{position:fixed!important;top:calc(env(safe-area-inset-top,0px) + 10px)!important;right:10px!important;left:auto!important;bottom:auto!important;width:30px!important;height:30px!important;min-width:0!important;border-radius:50%!important;z-index:4005!important;
  display:flex!important;align-items:center!important;justify-content:center!important;padding:0!important;margin:0!important;cursor:pointer!important;
  background:linear-gradient(rgba(var(--ts-accent-rgb,128,128,128),.10),rgba(var(--ts-accent-rgb,128,128,128),.10)),rgba(var(--ts-card-rgb),.4)!important;
  backdrop-filter:blur(15px)!important;-webkit-backdrop-filter:blur(15px)!important;border:1px solid rgba(var(--ts-accent-rgb,128,128,128),.28)!important;box-shadow:0 4px 16px var(--ts-shadow)!important;color:var(--notes-text-primary)!important;opacity:1!important}
#ts-btn svg{width:15px!important;height:15px!important;display:block!important}
/* 有页面开着时：× 放到所有页面上面 */
html.ts-ly body #ts-btn{z-index:4400!important}
/* 隐藏角落按钮：看不见，照样能点 */
html.ts-on.ts-nobtn body #ts-btn{opacity:0!important;box-shadow:none!important;border-color:transparent!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
#ts-nav{position:static!important;display:block!important;width:0!important;height:0!important;margin:0!important;padding:0!important;border:none!important}
#ts-nav .ts-nb{position:fixed!important;right:10px!important;left:auto!important;z-index:3990!important;width:30px!important;height:30px!important;min-width:0!important;border-radius:50%!important;
  display:flex!important;align-items:center!important;justify-content:center!important;padding:0!important;margin:0!important;cursor:pointer;
  background:linear-gradient(rgba(var(--ts-accent-rgb,128,128,128),.10),rgba(var(--ts-accent-rgb,128,128,128),.10)),rgba(var(--ts-card-rgb),.4)!important;
  backdrop-filter:blur(15px)!important;-webkit-backdrop-filter:blur(15px)!important;border:1px solid rgba(var(--ts-accent-rgb,128,128,128),.28)!important;box-shadow:0 4px 16px var(--ts-shadow)!important;color:var(--notes-text-primary)!important;
  opacity:0;pointer-events:none;transform:scale(.85);transition:opacity .2s,transform .2s}
#ts-nav .ts-nb.on{opacity:1!important;pointer-events:auto!important;transform:none!important}
#ts-nav #ts-up{top:calc(env(safe-area-inset-top,0px) + 48px)!important;bottom:auto!important}
#ts-nav #ts-down{top:auto;bottom:110px}
#ts-nav svg{width:15px!important;height:15px!important;display:block!important}
html.ts-on.ts-nonav body #ts-nav .ts-nb{opacity:0!important;box-shadow:none!important;border-color:transparent!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
html.ts-on:is(.ts-navoff,.ts-ly,.ts-open) body #ts-nav{display:none!important}

/* ===== 2.6 右侧边栏：透明、模糊、文字、边距跟着「其他界面尺寸」 ===== */
/* 酒馆的面板开着时（比如刚在扩展面板里打开这个脚本），右上角的按钮放到面板上面，免得被盖住 */
html.ts-pn body #ts-btn{z-index:4400!important}
#ts-scrim{position:fixed!important;inset:0!important;z-index:3999!important;background:rgba(0,0,0,.25)!important;opacity:0;pointer-events:none;transition:opacity .25s}
html.ts-open #ts-scrim{opacity:1;pointer-events:auto}
#ts-side,body.no-blur #ts-side{position:fixed!important;top:0!important;right:0!important;bottom:auto!important;left:auto!important;width:min(78vw,360px)!important;min-width:min(260px,100vw)!important;max-width:100vw!important;
  height:var(--ts-vh,100dvh)!important;min-height:0!important;max-height:var(--ts-vh,100dvh)!important;margin:0!important;padding:env(safe-area-inset-top,0px) 0 0!important;z-index:4000!important;
  display:flex!important;flex-direction:column!important;box-sizing:border-box!important;overflow:hidden!important;background:rgba(var(--ts-bg-rgb,14,14,14),var(--ts-pa,1))!important;opacity:1!important;
  backdrop-filter:blur(var(--ts-pop-blur,0px))!important;-webkit-backdrop-filter:blur(var(--ts-pop-blur,0px))!important;color:var(--notes-text-primary)!important;border:none!important;border-radius:18px 0 0 18px!important;
  box-shadow:-18px 0 48px -4px var(--ts-shadow3)!important;font-family:var(--font-main)!important;transform:translateX(calc(100% + 90px))!important;transition:transform .28s cubic-bezier(.2,.8,.2,1)!important}
html.ts-night body #ts-side{background:rgba(38,38,38,var(--ts-pa,1))!important}
@supports (color: color-mix(in srgb, red, blue)) {
  html.ts-night body #ts-side{background:color-mix(in srgb,color-mix(in srgb,var(--notes-bg) 86%,#fff) calc(var(--ts-pa,1) * 100%),transparent)!important;--notes-bg-tertiary:color-mix(in srgb,var(--notes-bg) 76%,#fff)}
}
html.ts-open #ts-side{transform:none!important}
html.ts-sclose body #ts-side{transform:none!important;transition:none!important;animation:tsSideOut .28s cubic-bezier(.4,0,1,1) both}
html.ts-snt body #ts-side{transition:none!important}
/* 底部留白：和顶部一样不加底色，透出侧边栏本身的毛玻璃（以前写的 background:inherit 会再叠一层底色，底部就多出一块发白） */
#ts-side::after{content:'';display:block;flex:none;height:calc(20px + env(safe-area-inset-bottom,0px));background:none}
#ts-side>.ts-top,#ts-side>.ts-scroll{position:relative;z-index:1}
#ts-side .ts-top{flex:none!important;height:55px!important;display:flex!important;align-items:center!important;gap:4px!important;padding:0 14px!important;margin:0!important}
#ts-side :is(.ts-dn,.ts-eye,.ts-hand){width:34px!important;height:34px!important;border:none!important;border-radius:0!important;padding:0!important;margin:0!important;cursor:pointer;
  display:flex!important;align-items:center!important;justify-content:center!important;background:none!important;box-shadow:none!important;color:var(--notes-text-primary)!important}
/* 顶部三个图标：日月和眼睛用主题色；手指平时用着重色，打开后用主题色 */
#ts-side :is(.ts-dn,.ts-eye){color:var(--ts-accent)!important}
#ts-side .ts-hand{color:var(--ts-acc,var(--ts-accent))!important}
#ts-side .ts-hand.on{color:var(--ts-accent)!important}
#ts-side :is(.ts-dn,.ts-eye,.ts-hand) svg{width:22px;height:22px;display:block;overflow:visible}
#ts-side .ts-dn svg.spin{animation:tsSpin .8s cubic-bezier(.3,.7,.3,1)}
#ts-side .ts-eye svg.blink{animation:tsBlink .35s ease}
#ts-side .ts-hand svg.tap{animation:tsPop .35s cubic-bezier(.3,.7,.3,1)}
#ts-side.hand{touch-action:none!important;-webkit-user-select:none!important;user-select:none!important}
#ts-side .ts-scroll{flex:1 1 auto!important;min-height:0!important;overflow-y:auto!important;padding:4px var(--ts-mx) 0!important;transition:opacity .25s,visibility .25s;
  -webkit-mask-image:linear-gradient(180deg,transparent 0,#000 12px,#000 calc(100% - 36px),transparent 100%);mask-image:linear-gradient(180deg,transparent 0,#000 12px,#000 calc(100% - 36px),transparent 100%)}
#ts-side .ts-scroll::after{content:'';display:block;height:calc(32px + env(safe-area-inset-bottom,0px))}
#ts-side.eye .ts-scroll{opacity:0!important;visibility:hidden!important;pointer-events:none!important}
#ts-side .ts-head{display:flex!important;align-items:center;gap:10px;padding:8px;border-radius:10px;cursor:pointer}
#ts-side .ts-head:hover,#ts-side .ts-head:active{background:var(--ts-accent-soft)!important}
/* 每一行左边的图标：主题色；名字是普通文字颜色 */
#ts-side .ts-ico{flex:none;width:20px;text-align:center;font-size:15px;color:var(--ts-accent)!important}
#ts-side .ts-ico[data-g]::before{content:attr(data-g)}
#ts-side .ts-txt{flex:1;min-width:0}
#ts-side .ts-lab{font-size:var(--ts-fi);font-weight:600;line-height:1.5;color:var(--notes-text-primary)!important}
#ts-side .ts-val{font-size:var(--ts-fn);line-height:1.5;color:var(--ts-name)!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ts-side .ts-bad{color:var(--ts-bad)!important}
#ts-side .ts-bad i{margin-right:4px;font-size:11px}
#ts-side .ts-row2{display:flex;flex-wrap:nowrap;align-items:baseline;gap:4px;min-width:0}
#ts-side .ts-row2 .ts-val.l{flex:0 100 auto;min-width:1.7em}
#ts-side .ts-row2 .ts-val.r{flex:0 1 auto;min-width:0;margin-left:auto;direction:rtl;text-align:right}
#ts-side .ts-row2 .ts-val.r::before,#ts-side .ts-row2 .ts-val.r::after{content:'\\200E'}
#ts-side .ts-who .ts-head{gap:12px}
html.ts-on body #ts-side .ts-av{flex:none;width:40px;height:40px;border-radius:50%!important;overflow:hidden;display:flex;align-items:center;justify-content:center;background:var(--notes-bg-tertiary);color:var(--notes-text-tertiary)}
html.ts-on body #ts-side .ts-av img{width:100%;height:100%;object-fit:cover;border:none!important;border-radius:50%!important;display:block}
#ts-side .ts-tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;max-height:40px;overflow:hidden}
#ts-side .ts-tag{font-size:calc(11px * var(--ts-pop-fs,1));line-height:16px;padding:1px 7px;border-radius:6px;background:rgba(var(--ts-bg-rgb,14,14,14),.5)!important;
  background:color-mix(in srgb,var(--notes-bg-tertiary) 50%,transparent)!important;color:var(--ts-name)!important;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ts-side .ts-tag.more{background:none!important}
#ts-side .ts-none{font-size:var(--ts-fn);color:var(--ts-name)!important}
#ts-side .ts-sep{height:1px;margin:8px 10px;transform:scaleY(.5);background:linear-gradient(90deg,transparent,var(--ts-dash) 25%,var(--ts-dash) 75%,transparent)!important}
#ts-side .ts-extra{display:none;padding:0 8px 8px 38px;flex-direction:column;gap:4px}
#ts-side .ts-item.op>.ts-extra{display:flex}
#ts-side .ts-fold{flex:none;width:26px;height:26px;display:flex;align-items:center;justify-content:center;background:none!important;border:none!important;box-shadow:none!important;padding:0!important;margin:0!important;cursor:pointer;color:var(--notes-text-secondary)!important;font-size:11px!important}
#ts-side .ts-fold i{transition:transform .2s}
#ts-side .ts-item.op>.ts-head .ts-fold i{transform:rotate(90deg)}
#ts-side .ts-line{display:flex;align-items:center;gap:8px;min-height:26px;font-size:var(--ts-fn);color:var(--notes-text-secondary)!important}
#ts-side .ts-line .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ts-side .ts-line .ts-cache{flex:none;width:30px;height:26px;display:flex;align-items:center;justify-content:center;border:none;border-radius:8px;background:transparent;color:var(--notes-text-secondary);cursor:pointer}

/* ===== 2.7 侧边栏美化的底图：上传图片后才显示；没图时是原来的毛玻璃 ===== */
#tsx-bg{position:absolute!important;inset:0!important;z-index:0!important;margin:0!important;padding:0!important;pointer-events:none!important;overflow:hidden!important;border-radius:inherit;display:none!important}
html.tsx-img #tsx-bg,#tsx-bg.fx{display:block!important}
#tsx-bg .bgs{position:absolute;inset:0;background-size:cover;background-position:center;background-repeat:no-repeat}
#tsx-bg canvas.rn{position:absolute;inset:0;width:100%;height:100%;display:block}
#tsx-bg .sh{position:absolute;inset:0;background:rgba(255,255,255,var(--tsx-shd,.35))}
html.ts-night #tsx-bg .sh{background:rgba(0,0,0,var(--tsx-shn,.45))}
html:not(.tsx-img) #tsx-bg :is(.bgs,.sh){display:none!important}
html.ts-on.tsx-img body #ts-side#ts-side{background:var(--notes-bg,#0E0E0E)!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
html.ts-on.tsx-img body #ts-side#ts-side::after{background:transparent!important}
html.ts-on.tsx-img body #ts-side .ts-scroll{text-shadow:0 0 6px rgba(var(--ts-bg-rgb,14,14,14),.55)}

/* ===== 2.8 页面外框：所有页面同一套，从顶端推下来；上边和右上角的 × 对齐，左右是统一的页边距 ===== */
#ts-dim{position:fixed!important;inset:0!important;background:rgba(0,0,0,.3)!important;opacity:0;pointer-events:none;transition:opacity .25s}
#ts-dim.on{opacity:1;pointer-events:auto}
/* 调整聊天背景时，后面不加暗色遮罩，方便看效果 */
#ts-dim.cb{background:transparent!important}
html.ts-on body .tsw{position:fixed!important;top:0!important;left:0!important;right:0!important;bottom:auto!important;box-sizing:border-box!important;display:none;flex-direction:column;
  width:auto!important;height:calc(var(--ts-vh,100dvh) - 20px);margin:0!important;padding:calc(env(safe-area-inset-top,0px) + 10px) var(--ts-mx) 0!important;overflow-x:clip;
  background:rgba(var(--ts-bg-rgb,14,14,14),var(--ts-pa,1))!important;backdrop-filter:blur(var(--ts-pop-blur,0px))!important;-webkit-backdrop-filter:blur(var(--ts-pop-blur,0px))!important;
  border:none!important;border-radius:0 0 20px 20px!important;box-shadow:0 20px 48px -6px var(--ts-shadow3,rgba(0,0,0,.6))!important;
  color:var(--notes-text-primary);font:400 var(--ts-fi)/1.5 var(--font-main)}
/* 高度跟着内容走的页面（编辑侧边栏美化、裁剪） */
html.ts-on body .tsw.fit{height:auto;max-height:calc(var(--ts-vh,100dvh) - 20px);overflow-y:auto;overflow-x:hidden;gap:10px;padding-bottom:calc(14px + env(safe-area-inset-bottom,0px))!important}
.tsw.fit>.hd{margin-bottom:2px}
html.ts-on body .tsw.on{display:flex;animation:tsDown .3s cubic-bezier(.2,.8,.2,1) both}
html.ts-on body .tsw.out{display:flex;animation:tsUp .24s cubic-bezier(.4,0,1,1) both;pointer-events:none}
.tsw [hidden]{display:none!important}
/* 标题行：大标题在屏幕正中，和右上角的 × 同一高度；左边放日月这类按钮，右边放版本号这类小字（让出 × 的位置）。标题用主题色 */
.tsw .hd{flex:none;position:relative;display:flex;align-items:center;justify-content:space-between;height:30px;margin:0 0 12px;min-width:0}
.tsw .hd .hl{display:flex;align-items:center;margin-left:-4px}
.tsw .hd .hr{max-width:30%;margin-right:max(0px,calc(46px - var(--ts-mx)));overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
.tsw .hd .hm{position:absolute;left:50%;top:0;transform:translateX(-50%);display:flex;align-items:center;max-width:calc(100% - 150px)}
.tsw .hd .hm .pre{position:absolute;right:100%;margin-right:2px!important}
.tsw .hd .ht{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:700 var(--ts-ft)/30px var(--font-display);color:var(--ts-accent)}
.tsw .hd .pre.turn i{animation:tsTurn .45s ease}
.tsw .ib.dn{width:34px!important;height:34px!important;padding:0!important;color:var(--notes-text-primary)!important}
.tsw .dn svg{width:22px;height:22px;display:block}
.tsw .dn svg.spin{animation:tsSpin .8s cubic-bezier(.3,.7,.3,1)}
/* 标题位置的切换开关：两个名字并排，当前的用主题色，另一个灰色；点一下，主题色的底滑到另一边 */
.tsw .hd.sg .hm{max-width:calc(100% - 84px)}
.tsw .hd.sg .hr{display:none}
.tsw .seg{position:relative;display:grid;grid-template-columns:1fr 1fr;align-items:center;min-width:0;height:30px;padding:2px;box-sizing:border-box;border-radius:999px;
  background:var(--notes-bg-tertiary);cursor:pointer;-webkit-user-select:none;user-select:none}
.tsw .seg .kn{position:absolute;top:2px;bottom:2px;left:2px;width:calc(50% - 2px);border-radius:999px;background:rgba(var(--ts-accent-rgb,128,128,128),.18);
  box-shadow:inset 0 0 0 1px rgba(var(--ts-accent-rgb,128,128,128),.35);transition:transform .28s cubic-bezier(.2,.8,.2,1)}
.tsw .seg[data-i="1"] .kn{transform:translateX(100%)}
.tsw .seg b{position:relative;z-index:1;min-width:0;padding:0 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;
  font:700 var(--ts-fi)/26px var(--font-display);color:var(--notes-text-tertiary);transition:color .25s}
.tsw .seg[data-i="0"] b[data-sv="0"],.tsw .seg[data-i="1"] b[data-sv="1"]{color:var(--ts-accent)}
/* 切换时内容左右滑动：先滑出去，换好内容再从另一边滑进来 */
@keyframes tsSlOL{to{opacity:0;transform:translateX(-24%)}}
@keyframes tsSlOR{to{opacity:0;transform:translateX(24%)}}
@keyframes tsSlIR{from{opacity:0;transform:translateX(24%)}to{opacity:1;transform:none}}
@keyframes tsSlIL{from{opacity:0;transform:translateX(-24%)}to{opacity:1;transform:none}}
.tsw .tsl-ol{animation:tsSlOL .15s ease-in both}
.tsw .tsl-or{animation:tsSlOR .15s ease-in both}
.tsw .tsl-ir{animation:tsSlIR .24s cubic-bezier(.2,.8,.2,1) both}
.tsw .tsl-il{animation:tsSlIL .24s cubic-bezier(.2,.8,.2,1) both}
/* 内容区：上下滚动，最下面一条渐隐 */
.tsw .bd{flex:1 1 auto;min-height:0;overflow-y:auto;padding-bottom:var(--ts-fade-h)}
.tsw .bd.form{display:flex;flex-direction:column;gap:10px;padding-bottom:calc(16px + env(safe-area-inset-bottom,0px))}
.tsw>.fd{position:absolute;bottom:0;left:0;right:0;height:var(--ts-fade-h);pointer-events:none;border-radius:0 0 20px 20px;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  background:linear-gradient(0deg,rgba(var(--ts-bg-rgb,14,14,14),var(--ts-pa,1)),rgba(var(--ts-bg-rgb,14,14,14),0));
  -webkit-mask-image:linear-gradient(0deg,#000 35%,transparent);mask-image:linear-gradient(0deg,#000 35%,transparent)}
/* 文字：大标题 18 / 700，小标题 15 / 700，条目名 14 / 600，普通文字 14 / 400，小字 12 / 400 */
.tsw .sub{display:block;flex:none;margin:0 4px 6px;font:700 var(--ts-fs)/1.4 var(--font-display);color:var(--ts-strong)}
.tsw .nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--ts-fi);font-weight:600;line-height:1.5;color:var(--ts-text2)}
.tsw .sm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--ts-fn);font-weight:400;line-height:1.5;color:var(--notes-text-tertiary)}
.tsw .cap{font-size:var(--ts-fn);font-weight:600;line-height:1.5;color:var(--notes-text-secondary)}
.tsw .note{font-size:var(--ts-fn);line-height:1.5;color:var(--notes-text-tertiary)}
.tsw .note.c{text-align:center}
.tsw .empty{padding:12px 4px;font-size:var(--ts-fn);line-height:1.5;color:var(--notes-text-tertiary)}

/* ===== 2.9 通用控件：输入框、图标按钮、开关、条目、标签、按钮行、表单、折叠栏、下拉栏 ===== */
/* 输入框：所有自己做的输入框都带 fi 类，酒馆原来的输入框不受影响 */
html.ts-on body :is(.tsw,#ts-cf) .fi{width:100%!important;box-sizing:border-box!important;margin:0!important;padding:7px 10px!important;border:none!important;border-radius:10px!important;outline:none!important;
  background-color:var(--notes-bg-tertiary)!important;color:var(--ts-strong)!important;font:400 var(--ts-fi)/1.5 var(--font-main)!important;box-shadow:none!important}
html.ts-on body :is(.tsw,#ts-cf) select.fi{padding-right:28px!important}
html.ts-on body .tsw textarea.fi{resize:vertical;min-height:110px}
html.ts-on body .tsw textarea.fi.big{height:420px;min-height:120px!important}
html.ts-on body .tsw textarea.fi.auto{min-height:36px!important;resize:none;overflow:hidden}
html.ts-on body .tsw :is(.tb,.fr,.trow,.tbox,.pick,.top,.tx)>.fi{flex:1 1 auto!important;width:auto!important;min-width:0!important}
html.ts-on body .tsw .tb>.fi{height:32px!important;margin-right:4px!important;padding:0 10px!important}
html.ts-on body .tsw .fi.ren{height:28px!important;padding:0 8px!important;border-radius:8px!important}
html.ts-on body .tsw .dd .fi{background-color:var(--notes-bg-secondary)!important}
.tsw input[type=range]{accent-color:var(--ts-accent)}
/* 搜索栏那一行 */
.tsw .tb{flex:none;display:flex;align-items:center;gap:2px;margin:0 0 8px;min-width:0}
.tsw .tb .sp{flex:1}
/* 图标按钮：没有框，按下时浅浅高亮，打开时用主题色；加号和缝预设是主题色圆底 */
.tsw .ib{flex:none;min-width:30px;width:auto;height:30px;display:flex!important;align-items:center;justify-content:center;gap:4px;padding:0 6px!important;margin:0!important;
  border:none!important;border-radius:8px!important;background:none!important;box-shadow:none!important;cursor:pointer;color:var(--notes-text-secondary)!important;font:400 var(--ts-fi)/1 var(--font-main);white-space:nowrap}
.tsw .ib i{color:inherit!important}
.tsw .ib span{font-size:var(--ts-fn)}
.tsw .ib:active{background:var(--ts-accent-soft)!important}
.tsw .ib.on{color:var(--ts-accent)!important}
.tsw .ib.bad{color:var(--ts-bad)!important}
.tsw .ib:disabled{opacity:.45;cursor:default}
.tsw .ib:is(.add,.hl){width:30px!important;min-width:30px!important;padding:0!important;border-radius:50%!important;background:var(--ts-accent)!important;color:var(--ts-ic-on)!important}
.tsw .ib:is(.add,.hl):active{opacity:.8}
.tsw.st .ib.hl{box-shadow:0 0 0 3px var(--ts-accent-soft)!important}
.tsw .ib.del{display:none!important}
:is(.tsw.multi,.tsw .multi) .ib.del{display:flex!important}
/* 条目末尾的小图标 */
.tsw .ab{flex:none;width:28px!important;height:28px!important;min-width:0!important;display:flex!important;align-items:center;justify-content:center;padding:0!important;margin:0!important;
  border:none!important;border-radius:8px!important;background:none!important;box-shadow:none!important;cursor:pointer;color:var(--notes-text-secondary)!important;font-size:var(--ts-fn)!important}
.tsw .ab:active{background:var(--ts-accent-soft)!important}
.tsw .ab.on{color:var(--ts-accent)!important}
/* 开关：侧边栏、页面、确认弹窗共用（类名用 ts-sw，美化里的开关样式会跳过它） */
:is(#ts-side,.tsw,#ts-cf) .ts-sw{flex:none;position:relative;display:flex;align-items:center;cursor:pointer;margin:0!important;padding:0!important}
:is(#ts-side,.tsw,#ts-cf) .ts-sw input{position:absolute!important;opacity:0!important;width:0!important;height:0!important;min-width:0!important;margin:0!important;border:none!important;appearance:none!important;-webkit-appearance:none!important}
:is(#ts-side,.tsw,#ts-cf) .ts-sw input::after{content:none!important;display:none!important}
:is(#ts-side,.tsw,#ts-cf) .ts-sw>i{flex:none;width:30px;height:17px;border-radius:9px;background:var(--notes-line-strong);position:relative;transition:background .2s;display:block}
:is(#ts-side,.tsw,#ts-cf) .ts-sw>i::after{content:'';position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:50%;background:var(--notes-bg);transition:transform .2s}
:is(#ts-side,.tsw,#ts-cf) .ts-sw input:checked+i{background:var(--ts-accent)}
:is(#ts-side,.tsw,#ts-cf) .ts-sw input:checked+i::after{transform:translateX(13px)}
:is(#ts-side,.tsw,#ts-cf) .ts-sw input:disabled+i{opacity:.4}
#ts-cf:not(.pri) .ts-sw input:checked+i{background:var(--ts-bad,#B2454A)}
/* 列表和条目：一行一个，没有框；按下和正在用的那一行用主题色淡底 */
.tsw .lst{display:flex;flex-direction:column;gap:2px}
.tsw .row{display:flex;align-items:center;gap:4px;min-width:0;padding:6px 2px 6px 8px;border-radius:12px}
.tsw .row:active,.tsw .row.cur{background:var(--ts-accent-soft)}
.tsw .row.cur .nm{color:var(--ts-accent)}
.tsw .pick{flex:1;min-width:0;display:flex;align-items:center;gap:8px;cursor:pointer;min-height:30px}
.tsw .pick>.nm{flex:0 1 auto}
.tsw .acts{flex:none;display:flex;align-items:center}
:is(.tsw.multi,.tsw .multi) .acts{display:none}
/* 多选的圆形勾选框：多选时红色；分组时主题色 */
.tsw .ck{flex:none;display:none;width:20px;height:20px;border-radius:50%;border:1.5px solid var(--notes-line-strong);box-sizing:border-box;align-items:center;justify-content:center;font-size:10px;color:transparent}
:is(.tsw.multi,.tsw .multi,.tsw.gm) .ck{display:flex}
.tsw .ck.on{background:var(--ts-bad);border-color:var(--ts-bad);color:#fff}
.tsw.gm .ck.on{background:var(--ts-accent);border-color:var(--ts-accent);color:var(--ts-on-accent)}
/* 拖动的三道横线 */
.tsw .grip{flex:none;width:24px;padding:6px 0;text-align:center;cursor:grab;color:var(--notes-text-tertiary);touch-action:none;font-size:var(--ts-fn)}
.tsw.srch .grip{visibility:hidden}
.tsw .drag{opacity:.5}
.tsw .flash{background:var(--ts-accent-soft)}
/* 标签：可以点的是圆角胶囊，只显示的是小方块 */
.tsw .chips{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.tsw .tg{display:inline-flex;align-items:center;gap:5px;max-width:100%;cursor:pointer;padding:4px 10px!important;margin:0!important;border:none!important;border-radius:999px!important;
  background:var(--notes-bg-tertiary)!important;color:var(--ts-text2)!important;font:400 var(--ts-fn)/1.4 var(--font-main)!important;box-shadow:none!important}
.tsw .tg.on{background:var(--ts-accent)!important;color:var(--ts-on-accent)!important}
.tsw .tg .t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tsw .tg .x{flex:none;display:inline-flex;font-size:10px;opacity:.75}
.tsw .chip{flex:none;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 7px;border-radius:6px;font-size:var(--ts-fn);line-height:16px;background:var(--notes-bg-tertiary);color:var(--notes-text-secondary)}
/* 标签栏：一行标签加最右边的标签图标；点标签图标后下面展开输入框 */
.tsw .tagbar{flex:none;display:flex;flex-direction:column;gap:8px;margin:0 0 10px;min-width:0}
.tsw .tagbar:empty{display:none}
.tsw :is(.trow,.tbox){display:flex;align-items:center;gap:6px;min-width:0}
.tsw .trow>.chips{flex:1}
/* 按钮行：加号的选项、确认弹窗、编辑页底部 */
.tsw .btns{display:flex;gap:8px;min-width:0}
.tsw .btns button{flex:1 1 0;min-width:0;display:flex;align-items:center;justify-content:center;gap:5px;cursor:pointer;margin:0!important;padding:8px 4px!important;border:none!important;border-radius:10px!important;
  background:var(--notes-bg-tertiary)!important;color:var(--ts-text2)!important;font:400 var(--ts-fi)/1.4 var(--font-main)!important;box-shadow:none!important;white-space:nowrap}
.tsw .btns button.pri{background:var(--ts-accent)!important;color:var(--ts-on-accent)!important;font-weight:600!important}
.tsw .btns button.bad{color:var(--ts-bad)!important}
.tsw .btns button:disabled{opacity:.5;cursor:default}
.tsw .mn{display:none;flex:none;margin:0 0 10px}
.tsw .mn.on{display:flex}
/* 编辑页的名字和图标那一行 */
.tsw .top{flex:none;display:flex;align-items:center;gap:2px;margin:0 0 8px;min-width:0;padding-left:4px}
.tsw .top>.tx{flex:1;min-width:0;display:flex;flex-direction:column}
.tsw .top>.nm{flex:1}
/* 表单：名字在左、输入框在右的一行；标题在上、输入框在下的一块；三个并排 */
.tsw .fs{display:flex;flex-direction:column;gap:10px}
.tsw .fr{display:flex;align-items:center;gap:10px;min-width:0}
.tsw :is(.fr,.sl)>.fl{flex:none;min-width:4.8em;white-space:nowrap;color:var(--ts-text2)}
.tsw .fr>.fl.grow{flex:1;min-width:0}
.tsw .fld{display:flex;flex-direction:column;gap:6px;min-width:0}
.tsw .fld>.lb{display:flex;align-items:center;gap:6px;color:var(--ts-text2)}
.tsw .fld>.lb .sm{margin-left:auto}
.tsw .g3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.tsw .g3>:is(label,div){display:flex;flex-direction:column;gap:4px;min-width:0;font-size:var(--ts-fn);color:var(--notes-text-secondary)}
/* 输入框下面的拖动条：按住上下拖，改变输入框的高度（手机上拖不了输入框的右下角） */
.tsw .vsz{flex:none;height:18px;margin-top:-6px;display:flex;align-items:center;justify-content:center;cursor:ns-resize;touch-action:none;-webkit-user-select:none;user-select:none}
.tsw .vsz::before{content:'';width:36px;height:4px;border-radius:2px;background:var(--notes-line-strong)}
.tsw .vsz:active::before{background:var(--ts-accent)}
/* 开关那一行：名字、右边一段小字、开关；开关打开后点这一行可以再展开 */
.tsw .sl{display:flex;align-items:center;gap:10px;min-height:30px;cursor:pointer;min-width:0}
.tsw .sl .v{flex:1;min-width:0;text-align:right;font-size:var(--ts-fn);color:var(--notes-text-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tsw .sl.dis{opacity:.45;pointer-events:none}
.tsw .pbox{display:none;flex-direction:column;gap:8px;padding:2px 0 6px}
.tsw .pbox.op{display:flex}
/* 折叠栏：标题一行，点一下展开或收起 */
.tsw .fold{flex:none;min-width:0}
.tsw .fh{display:flex;align-items:center;gap:8px;padding:8px 6px;border-radius:10px;cursor:pointer;font-weight:600;color:var(--ts-text2)}
.tsw .fh:active{background:var(--ts-accent-soft)}
.tsw .fh .ch{margin-left:auto;font-size:10px;transition:transform .2s}
.tsw .fold.op>.fh .ch{transform:rotate(90deg)}
.tsw .fold>.fb{display:none}
.tsw .fold.op>.fb{display:flex;flex-direction:column;gap:10px;padding:2px 4px 8px}
/* 下拉栏：搜索加选项列表；单选是圆点，多选也是圆点 */
.tsw .dd{display:none;flex-direction:column;gap:6px;padding:8px;border-radius:12px;background:var(--notes-bg-tertiary)}
.tsw .dd.on{display:flex}
.tsw .opts{display:flex;flex-direction:column;gap:2px;max-height:220px;overflow-y:auto}
.tsw .opt{display:flex;align-items:center;gap:8px;padding:6px;border-radius:8px;cursor:pointer;color:var(--ts-text2);min-width:0}
.tsw .opt:active{background:var(--ts-accent-soft)}
.tsw .opt .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tsw .opt .s{margin-left:6px;font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
.tsw .opt i.ok{flex:none;width:16px;height:16px;border-radius:50%;border:1.5px solid var(--notes-line-strong);box-sizing:border-box}
.tsw .opt.on i.ok{background:var(--ts-accent);border-color:var(--ts-accent);box-shadow:inset 0 0 0 2.5px var(--notes-bg-tertiary)}
.tsw .opt.on .t{color:var(--ts-strong);font-weight:600}
.tsw .ddb{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;box-sizing:border-box;min-width:0;padding:7px 10px!important;margin:0!important;border:none!important;border-radius:10px!important;
  background:var(--notes-bg-tertiary)!important;color:var(--ts-strong)!important;font:400 var(--ts-fi)/1.5 var(--font-main)!important;cursor:pointer;box-shadow:none!important}
.tsw .ddb span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* ===== 2.10 页面里的酒馆原来的内容：文字和页面统一；所有方框（边框、阴影、底色）去掉，只留输入框、下拉框、文本框；开关放在最右边 ===== */
html.ts-on body .tsw .nat{--SmartThemeBorderColor:transparent!important;--SmartThemeShadowColor:transparent!important;font-size:var(--ts-fi);line-height:1.5;color:var(--notes-text-primary)}
html.ts-on body .tsw .nat :is(h3,h4,.standoutHeader){font:700 var(--ts-fs)/1.4 var(--font-display)!important;color:var(--ts-strong)!important}
/* 边框和阴影：全部去掉（输入框、下拉框、文本框除外） */
html.ts-on body .tsw .nat :not(input,select,textarea,option){border-color:transparent!important;box-shadow:none!important;outline:none!important}
/* 底色：条目、按钮、图标、折叠栏都去掉；开关、选中的标签页、进度条保留（折叠栏的类名里也带 toggle，不算开关） */
html.ts-on body .tsw .nat :not(input,select,textarea,option,progress,[class*="toggle"]:not([class*="drawer"]),[class*="toggle"]:not([class*="drawer"]) *,[class*="switch"],[class*="switch"] *,[class*="active"],[class*="selected"],[class*="checked"],[aria-selected="true"]){background-color:transparent!important;background-image:none!important}
/* 折叠栏（每个扩展的名字那一行）：没有底色也没有框 */
html.ts-on body .tsw .nat :is(.inline-drawer,.inline-drawer-header,.inline-drawer-toggle,.inline-drawer-content){background:none!important;border:none!important;box-shadow:none!important}
/* 按下时：整行或按钮浅浅高亮 */
html.ts-on body .tsw .nat :is(.menu_button,.menu_button_icon,.right_menu_button,button,.inline-drawer-header,[class*="item"],[class*="script"],[class*="entry"]):active{background-color:var(--ts-accent-soft)!important}
html.ts-on body .tsw .nat .inline-drawer-header{padding:8px 6px!important;margin:0!important;border-radius:10px!important;font:600 var(--ts-fi)/1.5 var(--font-main)!important;color:var(--ts-text2)!important}
html.ts-on body .tsw .nat :is(.menu_button[class*="fa-"],.menu_button:empty,.menu_button_icon,.right_menu_button){padding:4px!important;min-width:0!important;color:var(--notes-text-secondary)!important}
/* 开关放在最右边：设置行是文字在左、开关在右；正则、酒馆助手的脚本行里，开关排到同一组按钮的最后 */
html.ts-on body .tsw .nat label.checkbox_label{display:flex!important;flex-direction:row-reverse!important;justify-content:space-between!important;align-items:center!important;gap:10px!important;width:100%!important}
html.ts-on body .tsw .nat label:is(.checkbox_label,.checkbox) input[type=checkbox]{margin:0!important;flex:none!important}
html.ts-on body .tsw .nat :is(label.checkbox,label:has(>input[type=checkbox]),[class*="toggle"]:not([class*="drawer"]),[class*="switch"]):not(input):not(.checkbox_label){order:99!important}
.tsk-hold{display:none!important}

/* ===== 2.11 确认弹窗：浏览器原生对话框，在最上层，从屏幕顶部推下来 ===== */
dialog#ts-cf{position:fixed!important;inset:0 0 auto 0!important;width:100%!important;max-width:100%!important;min-width:0!important;height:auto!important;max-height:none!important;min-height:0!important;
  margin:0!important;padding:0!important;border:none!important;outline:none!important;border-radius:0!important;background:transparent!important;box-shadow:none!important;overflow:visible!important;transform:none!important;color:var(--notes-text-primary)!important}
dialog#ts-cf:not([open]){display:none!important}
dialog#ts-cf[open]{display:block!important}
dialog#ts-cf::backdrop{background:rgba(0,0,0,.35)}
#ts-cf .c{box-sizing:border-box;display:flex;flex-direction:column;gap:12px;max-height:calc(var(--ts-vh,100dvh) - 20px);overflow-y:auto;margin:0;
  padding:calc(env(safe-area-inset-top,0px) + 48px) var(--ts-mx) 16px;border-radius:0 0 20px 20px;background:rgba(var(--ts-bg-rgb,14,14,14),var(--ts-pa,1));
  backdrop-filter:blur(var(--ts-pop-blur,0px));-webkit-backdrop-filter:blur(var(--ts-pop-blur,0px));font:400 var(--ts-fi)/1.5 var(--font-main);
  box-shadow:0 20px 48px -6px var(--ts-shadow3,rgba(0,0,0,.6));animation:tsDown .3s cubic-bezier(.2,.8,.2,1) both}
#ts-cf.out .c{animation:tsUp .24s cubic-bezier(.4,0,1,1) both}
#ts-cf .t{display:block;margin:0 4px;font:700 var(--ts-ft)/1.4 var(--font-display);color:var(--ts-strong)}
#ts-cf .i{margin:0 4px;font-size:var(--ts-fn);line-height:1.5;color:var(--notes-text-secondary)}
#ts-cf .l{display:flex;flex-direction:column;gap:4px;max-height:50vh;overflow-y:auto}
#ts-cf .it{display:flex;align-items:center;gap:10px;padding:9px 12px;border-radius:12px;background:var(--notes-bg-tertiary);cursor:pointer;color:var(--ts-text2)}
#ts-cf .it:active{background:var(--ts-accent-soft)}
#ts-cf .it.off{opacity:.55;cursor:default}
#ts-cf .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ts-cf .w{flex:none;font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
#ts-cf .r{display:flex;gap:8px}
#ts-cf .r button{flex:1;cursor:pointer;padding:10px!important;margin:0!important;border:none!important;border-radius:12px!important;background:var(--notes-bg-tertiary)!important;
  color:var(--ts-text2)!important;font:400 var(--ts-fi)/1.4 var(--font-main)!important;box-shadow:none!important}
#ts-cf .r button.bad{background:var(--ts-bad,#B2454A)!important;color:#fff!important;font-weight:600!important}
#ts-cf .r button.pri{background:var(--ts-accent)!important;color:var(--ts-on-accent)!important;font-weight:600!important}

/* ===== 2.12 角色 / 用户 / API 列表；分类；角色和用户的编辑页在列表右边那一半 ===== */
/* 列表和编辑页：点标题的切换开关左右滑动，各自上下滚动 */
#tsp .pvs,#tsp .pv{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
#tsp .row{position:relative;padding:6px 2px 6px 6px}
#tsp .pick{gap:10px}
html.ts-on body #tsp .av{flex:none;width:44px;height:44px;border-radius:50%!important;overflow:hidden;display:flex;align-items:center;justify-content:center;background:var(--notes-bg-tertiary);color:var(--notes-text-tertiary)}
html.ts-on body #tsp .av img{width:100%;height:100%;object-fit:cover;display:block;border:none!important;border-radius:inherit!important}
#tsp .txt{flex:1;min-width:0}
#tsp .txt>:is(.nm,.sm){display:block}
#tsp .tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px;max-height:38px;overflow:hidden}
#tsp .more{display:none!important}
/* 展开标签：搜索栏下面一行，点开后点标签筛选；多选时下面多一行提示 */
#tsp .tagbar .fh{padding:6px 4px}
#tsp .tagbar>.note{padding:0 4px}
.tsw .fh .sm{font-weight:400}
/* 大图：一行两张竖图，图片铺满整张卡片；最底部是渐变的毛玻璃（白天偏白，夜间偏黑），名字在上面 */
#tsp.grid .lst{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 10px;align-items:start}
#tsp.grid .row{flex-direction:column;align-items:stretch;gap:0;padding:0;background:none;border-radius:16px;overflow:hidden;
  -webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
#tsp.grid .row.cur{box-shadow:0 0 0 2px var(--ts-accent)}
#tsp.grid .pick{position:relative;display:block}
html.ts-on body #tsp.grid .av{width:100%;height:auto;aspect-ratio:2/3;border-radius:16px!important;font-size:26px}
/* 长按时不弹出系统的存图菜单，也拖不动图片 */
html.ts-on body #tsp.grid .av img{pointer-events:none;-webkit-user-drag:none;-webkit-touch-callout:none;transition:filter .2s}
#tsp.grid .row.op .av img{filter:brightness(.82)}
#tsp.grid .pick::after{content:'';position:absolute;left:0;right:0;bottom:0;height:20%;z-index:1;pointer-events:none;border-radius:0 0 16px 16px;
  background:linear-gradient(0deg,rgba(var(--ts-card-rgb,0,0,0),.8),rgba(var(--ts-card-rgb,0,0,0),.45) 45%,rgba(var(--ts-card-rgb,0,0,0),0));
  backdrop-filter:blur(16px) saturate(1.15);-webkit-backdrop-filter:blur(16px) saturate(1.15);
  -webkit-mask-image:linear-gradient(0deg,#000 55%,transparent);mask-image:linear-gradient(0deg,#000 55%,transparent)}
/* 名字：最底部居中；用户的备注在名字下面。颜色跟着日夜换 */
#tsp.grid .txt{position:absolute;left:0;right:0;top:auto;bottom:10px;z-index:2;display:flex;flex-direction:column;align-items:center;gap:1px;padding:0 10px;text-align:center;background:none;pointer-events:none}
#tsp.grid .txt .nm{max-width:100%;font-weight:700;color:var(--notes-text-primary);text-shadow:0 1px 4px rgba(var(--ts-card-rgb,0,0,0),.5)}
#tsp.grid .txt .sm{max-width:100%;color:var(--notes-text-secondary)}
#tsp.grid .tags{display:none}
/* 图标（导出、复制、删除、置顶、编辑，分类里多一个移出分类）：平时不显示；长按卡片（电脑上右键）后，在名字上面弹出一条毛玻璃胶囊
   图标最多六个，宽度调小一点，窄屏手机上也不会挤出卡片 */
#tsp.grid .acts{display:flex!important;position:absolute;left:6px;right:6px;bottom:42px;z-index:3;height:36px;padding:0 2px;flex-direction:row;align-items:center;justify-content:space-around;
  border-radius:999px;background:rgba(var(--ts-card-rgb,0,0,0),.55);box-shadow:0 6px 18px var(--ts-shadow,rgba(0,0,0,.3)),inset 0 0 0 1px rgba(var(--ts-edge-rgb,0,0,0),.14);
  backdrop-filter:blur(14px) saturate(1.2);-webkit-backdrop-filter:blur(14px) saturate(1.2);
  opacity:0;pointer-events:none;transform:translateY(6px) scale(.96);transition:opacity .18s,transform .22s cubic-bezier(.2,.8,.2,1)}
#tsp.grid .row:has(.txt .sm) .acts{bottom:62px}
#tsp.grid .row.op .acts{opacity:1;pointer-events:auto;transform:none}
#tsp.grid .acts .ab{width:24px!important;color:var(--notes-text-primary)!important}
#tsp.grid .acts .ab.on{color:var(--ts-accent)!important}
#tsp.grid .ck{position:absolute;right:8px;top:8px;z-index:3;background:rgba(0,0,0,.35);border-color:#fff}
#tsp.grid .row.drag{opacity:.35}
/* 多选：不能长按，图标不显示 */
#tsp.grid.multi .acts{display:none!important}
/* 分类：一行两个玻璃文件夹
   后层是普通的圆角长方形；角色卡（分类里排第一的那张）比后层高，从上面探出来；前层是异形的毛玻璃，左上角凸起一块斜边标签，只写分类名
   前层的主体（.fgl）和标签（.ftb）是并排的两块，不能套在一起：套在一起时里面那块的模糊会失效
   --fd-peek：角色卡从后层上面露出多少（.1 是 10%）。角色卡宽 72%、比例 2:3，高度是文件夹的 86.4%，所以后层的顶边 = 露出比例 × 86.4% */
#tsp .fds{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px 12px;margin:8px 0 18px}
#tsp .fd{position:relative;aspect-ratio:4/5;cursor:pointer;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;transition:transform .15s;--fd-peek:.1}
#tsp .fd .fbk{position:absolute;left:0;right:0;top:calc(var(--fd-peek) * 86.4%);bottom:0;border-radius:18px;
  background:rgba(var(--ts-accent-rgb,128,128,128),.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.3);transition:box-shadow .15s}
#tsp .fd .fcv{position:absolute;left:14%;right:14%;top:0;z-index:1;aspect-ratio:2/3;border-radius:12px;overflow:hidden;
  display:flex;align-items:center;justify-content:center;font-size:30px;color:var(--notes-text-tertiary);background:var(--notes-bg-tertiary);box-shadow:0 8px 18px rgba(0,0,0,.3)}
html.ts-on body #tsp .fd .fcv img{width:100%;height:100%;object-fit:cover;display:block;border:none!important;border-radius:0!important;pointer-events:none;-webkit-user-drag:none}
html.ts-on body #tsp .fd :is(.fgl,.ftb){position:absolute;z-index:2;box-sizing:border-box;background:rgba(var(--ts-card-rgb,0,0,0),.3)!important;
  backdrop-filter:blur(14px) saturate(1.4)!important;-webkit-backdrop-filter:blur(14px) saturate(1.4)!important}
html.ts-on body #tsp .fd .ftb{left:0;top:calc(64% - 16px);width:52%;height:16px;border-radius:14px 14px 0 0;
  clip-path:polygon(0 0,80% 0,100% 100%,0 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.4)}
html.ts-on body #tsp .fd .fgl{left:0;right:0;top:64%;bottom:0;display:flex;align-items:flex-end;padding:0 12px 10px;border-radius:0 18px 18px 18px;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.12),0 6px 16px rgba(0,0,0,.22)}
#tsp .fd .fn{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;color:var(--notes-text-primary)}
#tsp .fd:active{transform:scale(.97)}
#tsp .fd.drop{transform:scale(1.04)}
#tsp .fd.drop .fbk{box-shadow:0 0 0 2px var(--ts-accent),inset 0 1px 0 rgba(255,255,255,.3)}
/* 拖动时跟着手指走的小图 */
#tsp-ghost{position:fixed;left:0;top:0;z-index:2147483000;width:64px;aspect-ratio:2/3;border-radius:12px;overflow:hidden;pointer-events:none;opacity:.92;box-shadow:0 10px 24px rgba(0,0,0,.4)}
#tsp-ghost img{width:100%;height:100%;object-fit:cover;display:block}
/* API：配置下面挂模型，按住三道横线拖动配置 */
#tsp .cfg{margin:0 0 4px}
#tsp .grp{display:flex;align-items:center;gap:6px;padding:6px 2px;border-radius:12px;cursor:pointer;min-width:0}
#tsp .grp:active{background:var(--ts-accent-soft)}
/* 展开的配置往下滑时，标题行吸在顶部，直到滑过它下面的模型 */
#tsp .grp.op{position:sticky;top:0;z-index:5;background:rgba(var(--ts-bg-rgb,14,14,14),.96);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
#tsp .grp.op:active{background-image:linear-gradient(var(--ts-accent-soft),var(--ts-accent-soft))}
#tsp .grp .ch{flex:none;width:16px;text-align:center;font-size:10px;color:var(--notes-text-secondary);transition:transform .2s}
#tsp .grp.op .ch{transform:rotate(90deg)}
#tsp .subl{display:none;flex-direction:column;gap:2px;padding-left:30px}
#tsp .grp.op+.subl{display:flex}
#tsp .mrow{display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:10px;cursor:pointer;min-width:0}
#tsp .mrow:active,#tsp .mrow.cur{background:var(--ts-accent-soft)}
#tsp .mrow .nm{flex:1;font-weight:400;direction:rtl;text-align:left}
#tsp .mrow.cur .nm{color:var(--ts-accent);font-weight:600}

/* ===== 2.13 角色 / 用户 / API 编辑页（角色和用户的在列表页右边那一半，API 的是单独一层，都带 tsp-ed 类） ===== */
/* 头部：上面是长方形图的毛玻璃（没有图时用主题色），下面的内容像一张顶部两角圆的卡片压在图上；方形头像压在分界线上，token 数在右边 */
.tsp-ed .ehd{flex:none;position:relative;--tsp-r:22px}
.tsp-ed .cv{position:relative;isolation:isolate;height:150px;border-radius:16px 16px 0 0;overflow:hidden;background:var(--ts-accent);
  -webkit-mask-image:linear-gradient(#000,#000),radial-gradient(circle at 100% 100%,transparent calc(var(--tsp-r) - .5px),#000 var(--tsp-r)),radial-gradient(circle at 0 100%,transparent calc(var(--tsp-r) - .5px),#000 var(--tsp-r));
  -webkit-mask-size:100% calc(100% - var(--tsp-r) + 1px),var(--tsp-r) var(--tsp-r),var(--tsp-r) var(--tsp-r);-webkit-mask-position:0 0,0 100%,100% 100%;-webkit-mask-repeat:no-repeat;
  mask-image:linear-gradient(#000,#000),radial-gradient(circle at 100% 100%,transparent calc(var(--tsp-r) - .5px),#000 var(--tsp-r)),radial-gradient(circle at 0 100%,transparent calc(var(--tsp-r) - .5px),#000 var(--tsp-r));
  mask-size:100% calc(100% - var(--tsp-r) + 1px),var(--tsp-r) var(--tsp-r),var(--tsp-r) var(--tsp-r);mask-position:0 0,0 100%,100% 100%;mask-repeat:no-repeat}
.tsp-ed .ehd.img .cv::before{content:'';position:absolute;inset:-40px;z-index:-1;background:var(--tsp-hbg) center/cover no-repeat;filter:blur(20px)}
.tsp-ed .lw{position:relative;display:flex;justify-content:center;margin-top:calc(-1 * var(--tsp-r) - 42px)}
html.ts-on body .tsp-ed .eav{flex:none;position:relative;width:84px;height:84px;box-sizing:border-box;border-radius:50%!important;overflow:hidden;cursor:pointer;display:flex;align-items:center;justify-content:center;
  border:3px solid rgb(var(--ts-bg-rgb,14,14,14));background:var(--notes-bg-secondary);color:var(--notes-text-tertiary);font-size:26px;box-shadow:0 4px 16px var(--ts-shadow)}
html.ts-on body .tsp-ed .eav img{width:100%;height:100%;object-fit:cover;display:block;border:none!important;border-radius:inherit!important}
.tsp-ed .tok{position:absolute;right:2px;bottom:4px;font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
.tsp-ed .tok b{font-weight:600}
/* API 编辑页：已选模型，每行是模型名、标签、删除 */
.tsp-ed .ms{display:flex;flex-direction:column;gap:2px}
.tsp-ed .mi{display:flex;align-items:center;gap:4px;padding:4px 0 4px 8px;border-radius:10px;min-width:0}
.tsp-ed .mi .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl;text-align:left;color:var(--ts-text2)}
.tsp-ed .mt{padding:2px 0 6px 8px}

/* ===== 2.14 编辑方案：左上角日月切换白天 / 夜晚；左边两组尺寸、右边聊天预览（6:4）；下面是配色，点一行展开调色，点色号直接输入 ===== */
#ts-ed .mid{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:12px;align-items:stretch}
#ts-ed .szs{display:flex;flex-direction:column;gap:7px;min-width:0;padding:0 4px}
#ts-ed .szs .gap{height:6px}
#ts-ed .rg{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:6px;font-size:var(--ts-fn);color:var(--notes-text-secondary)}
#ts-ed .rg input[type=range]{width:100%!important;min-width:0!important;margin:0!important;padding:0!important}
#ts-ed .rg b{min-width:2.9em;text-align:right;font-weight:400;color:var(--ts-name)}
/* 预览：把真实的聊天区复制一份缩小放进来；颜色和尺寸都靠变量，调色时跟着变 */
#ts-ed .mk{position:relative;min-height:260px;height:100%;border-radius:12px;overflow:hidden;background:var(--notes-bg)}
#ts-ed .mk .pvbg{position:absolute;inset:0;background-size:cover;background-position:center}
#ts-ed .mk .pvi{position:absolute;left:0;bottom:0;transform-origin:left bottom;pointer-events:none}
#ts-ed .mk .pvn{position:absolute;left:8px;right:8px;bottom:10px;text-align:center;font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
html body #ts-ed .mk #chat{position:static!important;height:auto!important;max-height:none!important;min-height:0!important;overflow:visible!important;padding-top:8px!important;padding-bottom:8px!important}
#ts-ed .crow .pr{display:flex;align-items:center;gap:10px;padding:8px 6px;border-radius:10px;cursor:pointer;color:var(--ts-text2)}
#ts-ed .crow .pr:active,#ts-ed .crow.op>.pr{background:var(--ts-accent-soft)}
#ts-ed .crow .pr .t{flex:1;min-width:0}
/* 色号：点一下变成输入框 */
#ts-ed .crow .hx{flex:none;padding:2px 6px;margin:-2px 0;border-radius:6px;cursor:text;font-family:var(--font-mono);font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
#ts-ed .crow .hx:active{background:var(--ts-accent-soft)}
html.ts-on body #ts-ed .crow .fi.hxi{width:88px!important;flex:none!important;height:26px!important;padding:0 8px!important;font-family:var(--font-mono)!important;font-size:var(--ts-fn)!important;text-transform:uppercase}
#ts-ed .crow .ch{flex:none;width:14px;text-align:center;font-size:10px;color:var(--notes-text-secondary);transition:transform .2s}
#ts-ed .crow.op .ch{transform:rotate(90deg)}
html.ts-on body #ts-ed i.dot{flex:0 0 22px!important;display:block;width:22px!important;height:22px!important;min-width:22px!important;min-height:22px!important;padding:0!important;margin:0!important;
  box-sizing:border-box!important;border-radius:50%!important;border:1px solid var(--ts-edge2);overflow:hidden;font-size:0;line-height:0}
#ts-ed .pe{display:flex;flex-direction:column;gap:12px;padding:8px 6px 12px}
#ts-ed .hs{display:flex;align-items:center;gap:10px;font-size:var(--ts-fn);color:var(--notes-text-secondary)}
#ts-ed .hs span{flex:none;width:28px}
#ts-ed .hs b{flex:none;width:28px;text-align:right;font-weight:400;color:var(--ts-name)}
#ts-ed .pe input[type=range]{-webkit-appearance:none!important;appearance:none!important;flex:1;min-width:0;height:22px!important;border-radius:11px!important;margin:0!important;padding:0!important;border:1px solid var(--ts-edge2)!important;cursor:pointer}
#ts-ed .pe input[type=range]::-webkit-slider-runnable-track{height:22px!important;background:transparent!important;border:none!important;border-radius:11px!important}
#ts-ed .pe input[type=range]::-webkit-slider-thumb{-webkit-appearance:none!important;width:22px!important;height:22px!important;margin-top:0!important;border-radius:50%!important;background:transparent!important;border:3px solid #fff!important;box-shadow:0 1px 4px rgba(0,0,0,.4),inset 0 0 0 1px rgba(0,0,0,.15)!important}
#ts-ed .pe input[type=range]::-moz-range-track{height:22px;background:transparent;border:none}
#ts-ed .pe input[type=range]::-moz-range-thumb{width:16px;height:16px;border-radius:50%;background:transparent;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)}
#ts-ed .ft{flex:none;padding:10px 0 calc(14px + env(safe-area-inset-bottom,0px))}
#ts-ed .ft button.pri{flex:2 1 0}

/* ===== 2.15 编辑侧边栏美化、裁剪图片、裁剪头像、调整聊天背景 ===== */
#tsx-pop .tsx-ed{flex:none;position:relative;align-self:center;border-radius:14px;overflow:hidden;touch-action:none;background:#000;box-shadow:0 0 0 1px var(--notes-line)}
#tsx-pop .tsx-crop{cursor:grab}
#tsx-pop .tsx-crop img{position:absolute;left:0;top:0;max-width:none!important;max-height:none!important;border:none!important;border-radius:0!important;user-select:none;-webkit-user-select:none;pointer-events:none}
#tsx-pop .tsx-draw{cursor:crosshair}
#tsx-pop .tsx-draw canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
#tsx-pop .tsx-ctl{flex:none;display:flex;flex-direction:column;gap:10px;min-width:0}
#tsx-pop .tsx-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 14px;min-width:0}
#tsx-pop .tsx-rg{display:grid!important;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:6px;min-width:0;margin:0!important;padding:0!important;font-size:var(--ts-fn)!important;color:var(--notes-text-secondary)!important}
#tsx-pop .tsx-rg span{white-space:nowrap}
#tsx-pop .tsx-rg input[type=range]{width:100%!important;min-width:0!important;max-width:100%!important;margin:0!important;padding:0!important}
#tsx-pop .tsx-rg b{min-width:2.9em;text-align:right;font-weight:400;color:var(--ts-name);white-space:nowrap}
#tsx-pop .dis{opacity:.45;pointer-events:none}
/* 编辑侧边栏美化：左栏是开关和特效，右栏是侧边栏模拟图（在上面擦玻璃） */
#tsx-pop .tsf-g{flex:none;display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:10px;align-items:start}
#tsx-pop .tsf-l{display:flex;flex-direction:column;gap:8px;min-width:0;overflow-y:auto}
#tsx-pop .tsf-r{min-width:0;display:flex;justify-content:center}
#tsx-pop .tsf-r .tsx-ed{align-self:flex-start}
#tsx-pop .tsf-up{display:flex!important;align-items:center;justify-content:center;text-align:center;padding:10px;box-sizing:border-box;cursor:pointer;background:var(--notes-bg-tertiary)!important;color:var(--notes-text-tertiary);font-size:var(--ts-fn);line-height:1.6}
#tsx-pop .tsf-up i{display:block;margin:0 auto 6px;font-size:22px;color:var(--ts-accent)}
#tsx-pop .tsf-fx{display:flex;flex-direction:column;gap:2px}
#tsx-pop .tsf-fx button{display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px!important;margin:0!important;border:none!important;border-radius:10px!important;background:none!important;box-shadow:none!important;
  cursor:pointer;color:var(--ts-text2)!important;font:400 var(--ts-fi)/1.5 var(--font-main)!important;text-align:left}
#tsx-pop .tsf-fx button:active{background:var(--ts-accent-soft)!important}
#tsx-pop .tsf-fx button.on{background:var(--ts-accent)!important;color:var(--ts-on-accent)!important;font-weight:600!important}
#tsx-pop .tsf-l .btns button{padding:6px 4px!important;font-size:var(--ts-fn)!important}
/* 裁剪头像：白线是要裁的范围，外面变暗；方形里的虚线圆是头像实际显示的范围 */
#tsx-pop .cw{position:absolute;overflow:visible}
#tsx-pop .cfr{position:absolute;z-index:2;pointer-events:none;box-sizing:border-box;border:1.5px solid rgba(255,255,255,.95);box-shadow:0 0 0 9999px rgba(0,0,0,.55)}
#tsx-pop .cfr.sq::after{content:'';position:absolute;inset:0;border-radius:50%;border:1px dashed rgba(255,255,255,.7)}

/* ===== 2.16 格式、主题设置、编辑美化、背景、扩展 ===== */
/* 标题的切换开关：右边是新布局（.lite）。tsk-lh、tsk-full 只在酒馆原来的布局里显示；tsk-lonly、tsk-lnote 只在新布局里显示 */
#tsk.lite :is(.tsk-lh,.tsk-full){display:none!important}
#tsk:not(.lite) :is(.tsk-lonly,.tsk-lnote){display:none!important}
/* 主题设置的版本号：新布局里放在「字体」那一行的右边 */
#tsk.lite[data-k="theme"] .hd .hr{display:block;position:absolute;right:4px;top:calc(100% + 12px);z-index:2;max-width:55%;margin:0;line-height:calc(var(--ts-fs) * 1.4)}
/* 主题设置：最上面是字体（按内容的高度），下面美化、方案平分剩下的高度，各自滚动 */
#tsk.lite[data-k="theme"] .bd{display:flex;flex-direction:column;overflow:hidden;padding-bottom:0}
#tsk .split{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:6px}
#tsk .sec{flex:1 1 0;min-height:0;display:flex;flex-direction:column}
#tsk .sec>.lst{flex:1 1 auto;min-height:0;overflow-y:auto}
#tsk .sec:last-of-type>.lst{padding-bottom:var(--ts-fade-h)}
#tsk .div{flex:none;height:1px;margin:2px 10px;transform:scaleY(.5);background:linear-gradient(90deg,transparent,var(--ts-dash) 25%,var(--ts-dash) 75%,transparent)}
/* 字体：名称和两个图标一行，CSS 码在下面（随内容变高，最多 4 行），再下面是字体标签 */
#tsk .fnt{flex:none;display:flex;flex-direction:column;gap:8px;min-width:0}
#tsk .fnt>.sub{margin-bottom:0}
#tsk .fnt>.tb{margin:0}
html.ts-on body #tsk .fnt textarea.fi{display:block;min-height:36px!important;max-height:96px;resize:none;overflow-y:auto;font-family:var(--font-mono)!important;font-size:var(--ts-fn)!important;line-height:1.5!important}
#tsk .fnt .chips{max-height:76px;overflow-y:auto}
/* 编辑美化：自定义 CSS 占满剩下的高度 */
html.ts-on body #tsk-ed textarea.fi{flex:1 1 auto;min-height:0!important;resize:none;margin-bottom:calc(14px + env(safe-area-inset-bottom,0px))!important;font-family:var(--font-mono)!important;font-size:var(--ts-fn)!important;line-height:1.55!important}
/* 背景：一行四张方图 */
#tsk .bgs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
#tsk .bg{position:relative;aspect-ratio:1/1;border-radius:10px;overflow:hidden;cursor:pointer;background:var(--notes-bg-tertiary)}
#tsk .bg img{width:100%;height:100%;object-fit:cover;display:block;border:none!important;border-radius:0!important}
#tsk .bg.cur{box-shadow:0 0 0 2px var(--ts-accent)}
#tsk .bg:active{opacity:.75}
#tsk .bg .ck{position:absolute;top:5px;right:5px;background:rgba(0,0,0,.35);border-color:#fff}
/* 扩展：每个扩展一块，点名字展开它原来的设置；编辑时每行是拖动、名字、隐藏、删除 */
#tsk .ext .inline-drawer{margin:0!important;border:none!important;background:none!important;box-shadow:none!important;overflow:visible!important}
/* 展开的扩展往下滑时，名字那一行吸在顶部，直到滑过它的设置。只认脚本标记过的最外层折叠栏（tsk-top，见 24.2），扩展里面套的小折叠栏不吸
   底色和模糊和页面一样：没滑动时看不出底色，滑动时挡住下面滚过去的内容 */
html.ts-on body #tsk .ext .inline-drawer.tsk-top:has(>.inline-drawer-content[style*="block"],>.inline-drawer-header .inline-drawer-icon.up)>.inline-drawer-header{position:sticky!important;top:0!important;z-index:5!important;
  background:rgba(var(--ts-bg-rgb,14,14,14),var(--ts-pa,1))!important;backdrop-filter:blur(max(var(--ts-pop-blur,0px),12px))!important;-webkit-backdrop-filter:blur(max(var(--ts-pop-blur,0px),12px))!important}
.tsw .row.off .nm{opacity:.45}
/* 酒馆的「管理扩展程序」弹窗：从扩展页打开时（带 tsk-pop，见 24.2），左右留页边距基础值，底色、透明、模糊和右侧边栏一样 */
html.ts-on body dialog.popup.tsk-pop{width:calc(100vw - 2 * var(--ts-pad))!important;max-width:560px!important;min-width:0!important;
  max-height:calc(var(--ts-vh,100dvh) - 2 * var(--ts-pad))!important;margin:auto!important;padding:var(--ts-mx)!important;box-sizing:border-box!important;
  border:none!important;border-radius:20px!important;box-shadow:0 20px 48px -6px var(--ts-shadow3,rgba(0,0,0,.6))!important;
  background:rgba(var(--ts-bg-rgb,14,14,14),var(--ts-pa,1))!important;backdrop-filter:blur(var(--ts-pop-blur,0px))!important;-webkit-backdrop-filter:blur(var(--ts-pop-blur,0px))!important;
  color:var(--notes-text-primary)!important;font-size:var(--ts-fi)!important}
html.ts-on.ts-night body dialog.popup.tsk-pop{background:rgba(38,38,38,var(--ts-pa,1))!important}
@supports (color: color-mix(in srgb, red, blue)) {
  html.ts-on.ts-night body dialog.popup.tsk-pop{background:color-mix(in srgb,color-mix(in srgb,var(--notes-bg) 86%,#fff) calc(var(--ts-pa,1) * 100%),transparent)!important}
}
html.ts-on body dialog.popup.tsk-pop::backdrop{background:rgba(0,0,0,.3)}
/* 弹窗里面：各块和各个扩展条目原来的底色、阴影去掉，只留一条细边框，透出弹窗的毛玻璃 */
html.ts-on body dialog.popup.tsk-pop :is(.popup-body,.popup-content,.popup-controls,.extensions_info,.extension_block){background:transparent!important;box-shadow:none!important;border-color:var(--notes-line)!important}

/* ===== 2.17 预设和世界书的编辑页：条目、分组、预设设置折叠栏、缝预设 ===== */
/* 条目：拖动、（分组时的勾选框）、名字、几个小图标、最右边的开关 */
:is(#tsy-ed,#tsb-ed) .pr{display:flex;align-items:center;gap:6px;padding:5px 2px;border-radius:10px;min-width:0}
:is(#tsy-ed,#tsb-ed) .pr:active{background:var(--ts-accent-soft)}
:is(#tsy-ed,#tsb-ed) .pr .nm{flex:1;font-weight:400}
:is(#tsy-ed,#tsb-ed) .pr.off .nm{opacity:.45}
/* 分组：组头是折叠箭头、组名、条目数、重命名、取消分组、开关（开关和条目的开关对齐在最右边）；组里的条目往里缩 */
:is(#tsy-ed,#tsb-ed) .gh{display:flex;align-items:center;gap:6px;padding:6px 2px 6px 6px;border-radius:10px;cursor:pointer;min-width:0;font-weight:600;color:var(--ts-text2)}
:is(#tsy-ed,#tsb-ed) .gh:active,:is(#tsy-ed,#tsb-ed) .gb.drop>.gh{background:var(--ts-accent-soft)}
/* 预设：展开的分组往下滑时，组头吸在顶部，直到滑过组里的条目；「更多设置」不吸顶 */
#tsy-ed .gb.op>.gh{position:sticky;top:0;z-index:5;background:rgba(var(--ts-bg-rgb,14,14,14),.96);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
#tsy-ed .gb.op>.gh:active,#tsy-ed .gb.op.drop>.gh{background-image:linear-gradient(var(--ts-accent-soft),var(--ts-accent-soft))}
:is(#tsy-ed,#tsb-ed) .gh .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
:is(#tsy-ed,#tsb-ed) .gh .c{font-size:var(--ts-fn);font-weight:400;color:var(--notes-text-tertiary)}
:is(#tsy-ed,#tsb-ed) .gh .ch{flex:none;width:14px;text-align:center;font-size:10px;transition:transform .2s}
:is(#tsy-ed,#tsb-ed) .gb.op>.gh .ch{transform:rotate(90deg)}
:is(#tsy-ed,#tsb-ed) .gb.off>.gh .t{opacity:.5}
:is(#tsy-ed,#tsb-ed) .gc{padding-left:16px;min-height:4px}
:is(#tsy-ed,#tsb-ed) .gb:not(.op)>.gc{display:none}
:is(#tsy-ed,#tsb-ed).srch .gb>.gc{display:block}
/* 预设设置折叠栏：放的是酒馆原来的参数；预设选择栏和提示词管理器已经在这个页面里了，不再重复显示 */
#tsy-ed .fold.op>.fb{max-height:45vh;overflow-y:auto}
#tsy-ed .nat :is(#completion_prompt_manager,#respective-presets-block,.drag-grabber,#lm_button_panel_pin_div){display:none!important}
/* 缝预设：开着时换成左右两栏，左边 6、右边 4；两边都按分组显示 */
#tsy-ed.st .norm,#tsy-ed:not(.st) .stw{display:none!important}
#tsy-ed :is(.norm,.stw){flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
#tsy-ed .sg{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:10px}
#tsy-ed .col{min-height:0;display:flex;flex-direction:column;gap:6px}
#tsy-ed .col>.cap{flex:none;padding:0 4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#tsy-ed .col>.lst{flex:1 1 auto;min-height:0;overflow-y:auto;padding-bottom:var(--ts-fade-h)}
#tsy-ed .col .gc{padding-left:10px}
/* 引导：先点右边，再点左边 */
#tsy-ed .sgd{flex:none;padding:6px 8px;border-radius:10px;background:var(--notes-bg-tertiary);color:var(--notes-text-secondary)}
#tsy-ed .sgd.on{background:var(--ts-accent-soft);color:var(--ts-text2)}
/* 右边的条目：用小字；可以多选，没有勾选框，选中的用主题色淡底和主题色文字 */
#tsy-ed .br{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:10px;cursor:pointer;min-width:0}
#tsy-ed .br .nm{flex:1;font-weight:400;font-size:var(--ts-fn)}
#tsy-ed .br:active{background:var(--ts-accent-soft)}
#tsy-ed .br.on{background:var(--ts-accent-soft)}
#tsy-ed .br.on .nm{color:var(--ts-accent);font-weight:600}
#tsy-ed [data-bl] .gh{font-size:var(--ts-fn)}
#tsy-ed .pkb{flex:none;display:flex;flex-direction:column;gap:4px;max-height:40vh;overflow-y:auto;padding:6px;border-radius:10px;background:var(--notes-bg-tertiary)}
html.ts-on body #tsy-ed .pkb .fi{background-color:var(--notes-bg-secondary)!important}
#tsy-ed .pk{padding:6px;border-radius:8px;cursor:pointer;font-size:var(--ts-fn);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ts-text2)}
#tsy-ed .pk:active,#tsy-ed .pk.on{background:var(--ts-accent-soft)}
#tsy-ed .pk i{margin-right:6px;color:var(--notes-text-tertiary)}

/* ===== 2.18 世界书列表：上面是已启用的世界书，下面是其他世界书 ===== */
#tsb .sub{margin:4px 4px 6px}
#tsb :is(.lst,.empty)+.sub{margin-top:14px}

/* ===== 2.19 聊天：长按菜单、多选、加号展开栏、首页 ===== */
/* 手机上长按时不选中文字、不弹出系统菜单；要复制请用菜单里的「复制」 */
@media (pointer:coarse){html.tsm-on #chat .mes .mes_text{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}}
/* 气泡上原来的按钮都收进长按菜单；左右切换回复的箭头、改写时的确认取消那一排保留 */
html.tsm-on #chat .mes .mes_buttons{display:none!important}
/* 长按菜单：底色、透明、模糊和右侧边栏一样（「其他界面尺寸」），夜间也用侧边栏那种偏亮的底色；一行最多 5 个，点「更多」在下面展开第二排 */
html.ts-on body #tsm-menu{position:fixed;z-index:4300;display:none;flex-direction:column;gap:4px;padding:6px;box-sizing:border-box;border-radius:14px;
  background:rgba(var(--ts-bg-rgb,14,14,14),var(--ts-pa,1))!important;backdrop-filter:blur(var(--ts-pop-blur,0px))!important;-webkit-backdrop-filter:blur(var(--ts-pop-blur,0px))!important;
  border:1px solid var(--ts-edge2,rgba(255,255,255,.15));box-shadow:0 8px 24px var(--ts-shadow,rgba(0,0,0,.3));font-family:var(--font-main)}
html.ts-on.ts-night body #tsm-menu{background:rgba(38,38,38,var(--ts-pa,1))!important}
@supports (color: color-mix(in srgb, red, blue)) {
  html.ts-on.ts-night body #tsm-menu{background:color-mix(in srgb,color-mix(in srgb,var(--notes-bg) 86%,#fff) calc(var(--ts-pa,1) * 100%),transparent)!important}
}
html.ts-on body #tsm-menu.on{display:flex;animation:tsFade .16s ease-out both}
#tsm-menu .g{display:grid;gap:2px}
#tsm-menu .g.mr{display:none;padding-top:4px;border-top:1px solid var(--ts-edge2,rgba(255,255,255,.15))}
#tsm-menu.mo .g.mr{display:grid}
#tsm-menu.mo [data-mk="more"]{background:var(--ts-accent-soft)}
/* 长按菜单和加号展开栏共用的按钮 */
:is(#tsm-menu,#tsm-pad) .it{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-width:0;padding:8px 2px;border-radius:10px;cursor:pointer;
  color:var(--ts-text2);font-size:var(--ts-fn);line-height:1.2;-webkit-user-select:none;user-select:none}
:is(#tsm-menu,#tsm-pad) .it:active{background:var(--ts-accent-soft)}
:is(#tsm-menu,#tsm-pad) .it>:is(i,.ico){width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:18px;color:var(--ts-accent)}
:is(#tsm-menu,#tsm-pad) .it .ico :is(img,svg){max-width:22px;max-height:22px}
:is(#tsm-menu,#tsm-pad) .it>span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#tsm-menu .it{gap:3px;padding:6px 1px;border-radius:8px;font-size:calc(11px * var(--ts-pop-fs,1))}
#tsm-menu .it>:is(i,.ico){width:20px;height:20px;font-size:15px}
#tsm-menu .it .ico :is(img,svg){max-width:18px;max-height:18px}
#tsm-menu .it.bad>i{color:var(--ts-bad,#B2454A)}
/* 多选：每条气泡右上角出现开关（位置和美化里删除消息的开关一样），输入框换成三个按钮 */
html.tsm-multi #chat .mes{cursor:pointer}
#chat .mes .tsm-ck{display:none;position:absolute!important;top:18px!important;right:16px!important;left:auto!important;margin:0!important;z-index:60!important;pointer-events:none}
html.tsm-multi #chat .mes .tsm-ck{display:block}
html.tsm-multi :is(#send_form,#tsm-pad){display:none!important}
#tsm-bar{display:none;gap:8px;padding:4px 0}
html.tsm-multi #tsm-bar{display:flex}
#tsm-bar button{flex:1;cursor:pointer;padding:9px 6px!important;margin:0!important;border-radius:12px!important;border:1px solid var(--ts-edge2,rgba(255,255,255,.15))!important;
  background:rgba(var(--ts-card-rgb,0,0,0),.4)!important;backdrop-filter:blur(15px);-webkit-backdrop-filter:blur(15px);box-shadow:0 2px 10px var(--ts-shadow,rgba(0,0,0,.3))!important;
  color:var(--ts-text2)!important;font:400 var(--ts-fi)/1.4 var(--font-main)!important}
#tsm-bar button.bad{color:#e06666!important}
#tsm-bar button i{margin-right:4px}
/* 加号：直接放在酒馆菜单按钮原来的位置（菜单按钮和魔法棒藏起来），大小用酒馆输入区按钮的变量，所以哪台设备上都在同一个位置；点一下转成 × */
html.tsm-on #leftSendForm :is(#options_button,#extensionsMenuButton){display:none!important}
html.tsm-on #leftSendForm #tsm-plus{flex:none;box-sizing:border-box;width:var(--bottomFormBlockSize,28px);height:var(--bottomFormBlockSize,28px);margin:0!important;padding:0!important;
  display:flex;align-items:center;justify-content:center;cursor:pointer;color:var(--ts-accent);font-size:var(--bottomFormIconSize,17px)}
#tsm-plus i{transition:transform .25s ease}
#tsm-plus.on i{transform:rotate(45deg)}
/* 展开栏打开时：输入框上面的输入助手、快速回复先折叠起来 */
html.tsm-padon :is(#qr--bar,[id*="input_helper"],[id*="input-helper"],[class*="input-helper"],[class*="input_helper"]){display:none!important}
html.tsm-padon #send_form>:not(#nonQRFormItems):not(#file_form){display:none!important}
html.tsm-padon #form_sheld>:not(#send_form):not(#tsm-pad):not(#tsm-bar):not(#dialogue_del_mes){display:none!important}
/* 展开栏：底色、透明、模糊和右侧边栏完全一样（「其他界面尺寸」）；高度固定为两行图标，切换电脑 / 手机模式时不变 */
html.ts-on body #tsm-pad{display:none;position:relative;box-sizing:border-box;height:var(--tsm-pad-h,196px);margin-top:8px;padding:32px 8px 4px;border-radius:18px;
  background:rgba(var(--ts-bg-rgb,14,14,14),var(--ts-pa,1))!important;backdrop-filter:blur(var(--ts-pop-blur,0px))!important;-webkit-backdrop-filter:blur(var(--ts-pop-blur,0px))!important;
  border:none!important;box-shadow:0 8px 28px -4px var(--ts-shadow3,rgba(0,0,0,.6))!important;color:var(--notes-text-primary);font-family:var(--font-main)}
html.ts-on.ts-night body #tsm-pad{background:rgba(38,38,38,var(--ts-pa,1))!important}
@supports (color: color-mix(in srgb, red, blue)) {
  html.ts-on.ts-night body #tsm-pad{background:color-mix(in srgb,color-mix(in srgb,var(--notes-bg) 86%,#fff) calc(var(--ts-pa,1) * 100%),transparent)!important}
}
html.ts-on body #tsm-pad.on{display:flex;flex-direction:column;animation:tsIn .2s ease-out both}
#tsm-pad :is(.gear,.mode){position:absolute;top:4px;width:26px;height:26px;display:flex;align-items:center;justify-content:center;cursor:pointer;border-radius:8px;color:var(--notes-text-secondary);font-size:13px}
#tsm-pad .gear{right:6px}
#tsm-pad .mode{right:34px}
#tsm-pad :is(.mode,.gear):active{background:var(--ts-accent-soft)}
#tsm-pad .gear.on{color:var(--ts-accent)}
#tsm-pad .pages{flex:1 1 auto;min-height:0;display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}
#tsm-pad .pages::-webkit-scrollbar{display:none}
#tsm-pad.pc .pages{overflow-x:hidden;scroll-snap-type:none}
#tsm-pad .pg{flex:0 0 100%;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr));gap:4px;scroll-snap-align:start}
#tsm-pad .foot{flex:none;height:24px;display:flex;align-items:center;justify-content:center;gap:12px;font-size:var(--ts-fn);color:var(--notes-text-secondary)}
#tsm-pad .foot em{font-style:normal;color:var(--notes-text-tertiary)}
#tsm-pad .dots{display:flex;gap:6px}
#tsm-pad .dots i{width:6px;height:6px;border-radius:50%;background:var(--notes-line-strong,#444)}
#tsm-pad .dots i.on{background:var(--ts-accent)}
#tsm-pad .foot b{min-width:3em;text-align:center;font-weight:400}
#tsm-pad .foot span{width:30px;height:22px;display:flex;align-items:center;justify-content:center;border-radius:8px;cursor:pointer;color:var(--ts-accent)}
#tsm-pad .foot span:active{background:var(--ts-accent-soft)}
#tsm-pad .foot span.off{opacity:.3;pointer-events:none}
/* 齿轮打开：所有条目排成一格一格，在固定的高度里上下滚动；右上角的 × 隐藏，隐藏的条目变灰、排到最后，右上角是 + */
#tsm-pad .ed{flex:1 1 auto;min-height:0;overflow-y:auto;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-rows:66px;gap:4px;align-content:start;scrollbar-width:none}
#tsm-pad .ed::-webkit-scrollbar{display:none}
#tsm-pad .ed .it{cursor:grab;touch-action:pan-y}
#tsm-pad .ed .it.off>:is(i,.ico){color:var(--notes-text-tertiary);filter:grayscale(1);opacity:.5}
#tsm-pad .ed .it.off>span{opacity:.5}
#tsm-pad .ed .it.drag{opacity:.45}
#tsm-pad .bx{position:absolute;top:3px;right:5px;width:16px;height:16px;display:flex;align-items:center;justify-content:center;border-radius:50%;cursor:pointer;
  background:rgba(128,128,128,.45);color:rgba(255,255,255,.95);font-size:9px;line-height:1}
#tsm-pad .bx i{width:auto;height:auto;font-size:9px;color:inherit}
#tsm-pad .empty{padding:10px 4px;font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
/* 首页：没打开聊天时铺满整个屏幕，盖住酒馆原来的欢迎页；左右用页边距基础值。输入框、上下边缘的渐变、回顶回底都藏起来
   整页底色直接用方案的背景色，不透明、不加模糊 */
html.tsm-on #chat .tsm-hide{display:none!important}
html.tsm-home #chat>.mes{display:none!important}
html.tsm-home :is(#form_sheld,#ts-edge-t,#ts-edge-b,#ts-nav){display:none!important}
html.ts-on body #tsm-home{position:fixed!important;top:0!important;left:0!important;right:auto!important;bottom:auto!important;width:100vw!important;height:var(--ts-vh,100dvh)!important;
  z-index:3990!important;box-sizing:border-box;display:flex;flex-direction:column;margin:0;padding:calc(env(safe-area-inset-top,0px) + 10px) var(--ts-mx,10px) 0;overflow:hidden;
  background:rgb(var(--ts-bg-rgb,14,14,14))!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;
  color:var(--notes-text-primary);font:400 var(--ts-fi)/1.5 var(--font-main)}
#tsm-home *{box-sizing:border-box}
/* 标题「信息」：在屏幕正中，和右上角的侧边栏开关同一高度，用主题色 */
#tsm-home .hh{flex:none;height:30px;display:flex;align-items:center;justify-content:center;margin:0 0 12px}
#tsm-home .hh b{font:700 var(--ts-ft)/30px var(--font-display);color:var(--ts-accent)}
#tsm-home .hc{flex:none;display:block;margin:0 4px 8px;font:700 var(--ts-fs)/1.4 var(--font-display);color:var(--ts-strong)}
/* 最近聊天：3 张圆角长方形的大图，名字在图片顶部 */
#tsm-home .rcs{flex:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:0}
#tsm-home .rcs>.empty{grid-column:1/-1}
#tsm-home .rc{position:relative;aspect-ratio:2/3;border-radius:14px;overflow:hidden;cursor:pointer;
  display:flex;align-items:center;justify-content:center;background:var(--notes-bg-tertiary);color:var(--notes-text-tertiary);font-size:26px}
#tsm-home .rc:active{opacity:.8}
#tsm-home .rc img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;border:none!important;border-radius:0!important}
#tsm-home .rc .rn{position:absolute;left:0;right:0;top:0;padding:8px 8px 22px;text-align:center;background:linear-gradient(180deg,rgba(0,0,0,.55),rgba(0,0,0,0));
  color:#fff;font-size:var(--ts-fn);font-weight:600;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-shadow:0 1px 3px rgba(0,0,0,.5)}
/* 下面一块：顶部两角圆的面板，压住大图下面三分之一，里面是搜索框和历史聊天
   整块是毛玻璃，底色、透明、模糊和右侧边栏完全一样（「其他界面尺寸」）；--hp-c 是面板的底色，列表上下两条渐变也用它 */
html.ts-on body #tsm-home .hp{position:relative;z-index:2;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:8px;
  margin-top:calc((100vw - 2 * var(--ts-mx,10px) - 20px) / -6);padding:12px 10px 0;border-radius:22px 22px 0 0;
  box-shadow:0 -10px 30px -12px var(--ts-shadow3,rgba(0,0,0,.6));--hp-c:rgba(var(--ts-bg-rgb,14,14,14),var(--ts-pa,1));
  background:var(--hp-c)!important;backdrop-filter:blur(var(--ts-pop-blur,0px))!important;-webkit-backdrop-filter:blur(var(--ts-pop-blur,0px))!important}
html.ts-on.ts-night body #tsm-home .hp{--hp-c:rgba(38,38,38,var(--ts-pa,1))}
@supports (color: color-mix(in srgb, red, blue)) {
  html.ts-on.ts-night body #tsm-home .hp{--hp-c:color-mix(in srgb,color-mix(in srgb,var(--notes-bg) 86%,#fff) calc(var(--ts-pa,1) * 100%),transparent)}
}
/* 没有最近聊天时，面板不往上压，免得盖住「最近聊天」几个字 */
html.ts-on body #tsm-home.nr .hp{margin-top:12px}
html.ts-on body #tsm-home .hq{flex:none;width:100%;margin:0;padding:7px 12px;border:none;border-radius:12px;outline:none;box-shadow:none;
  background:var(--notes-bg-tertiary);color:var(--ts-strong);font:400 var(--ts-fi)/1.5 var(--font-main)}
/* 历史聊天：圆形头像、名字和最近一条内容；右边上面是时间，下面是置顶和删除；上下滑动
   列表的顶部（搜索框下面）和底部各一条渐变毛玻璃，做法和聊天区上下边缘一样 */
#tsm-home .hlw{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
#tsm-home .hl{flex:1 1 auto;min-height:0;overflow-y:auto;padding-top:6px;padding-bottom:calc(30px + env(safe-area-inset-bottom,0px));scrollbar-width:none}
#tsm-home .hl::-webkit-scrollbar{display:none}
html.ts-on body #tsm-home :is(.hft,.hfb){position:absolute;left:-10px;right:-10px;z-index:3;pointer-events:none;
  backdrop-filter:blur(10px)!important;-webkit-backdrop-filter:blur(10px)!important}
html.ts-on body #tsm-home .hft{top:0;height:28px;background:linear-gradient(180deg,var(--hp-c),transparent);
  -webkit-mask-image:linear-gradient(180deg,#000 0%,rgba(0,0,0,.85) 35%,rgba(0,0,0,.4) 70%,transparent 100%);mask-image:linear-gradient(180deg,#000 0%,rgba(0,0,0,.85) 35%,rgba(0,0,0,.4) 70%,transparent 100%)}
html.ts-on body #tsm-home .hfb{bottom:0;height:calc(32px + env(safe-area-inset-bottom,0px));background:linear-gradient(0deg,var(--hp-c),transparent);
  -webkit-mask-image:linear-gradient(0deg,#000 0%,rgba(0,0,0,.85) 35%,rgba(0,0,0,.4) 70%,transparent 100%);mask-image:linear-gradient(0deg,#000 0%,rgba(0,0,0,.85) 35%,rgba(0,0,0,.4) 70%,transparent 100%)}
#tsm-home .hr{display:flex;align-items:center;gap:12px;width:100%;min-width:0;padding:6px 4px;border-radius:14px;cursor:pointer}
#tsm-home .hr:active{background:var(--ts-accent-soft)}
#tsm-home .hav{flex:none;width:56px;height:56px;border-radius:50%!important;overflow:hidden;display:flex;align-items:center;justify-content:center;background:var(--notes-bg-tertiary);color:var(--notes-text-tertiary);font-size:20px}
#tsm-home .hav img{width:100%;height:100%;object-fit:cover;display:block;border:none!important;border-radius:50%!important}
#tsm-home .htx{flex:1 1 0;min-width:0;overflow:hidden}
#tsm-home .hn{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;font-size:var(--ts-fi);color:var(--ts-text2)}
#tsm-home .l2{display:block;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
#tsm-home .hs{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:4px}
#tsm-home .tm{font-size:var(--ts-fn);color:var(--notes-text-tertiary);white-space:nowrap}
#tsm-home .hbs{display:flex;align-items:center}
#tsm-home .hb{flex:none;width:26px;height:26px;display:flex;align-items:center;justify-content:center;border-radius:8px;cursor:pointer;color:var(--notes-text-secondary);font-size:var(--ts-fn)}
#tsm-home .hb.on{color:var(--ts-accent)}
#tsm-home .hb:active{background:var(--ts-accent-soft)}
#tsm-home .empty{padding:12px 4px;font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
`

  // ==================== 3. 页面框架和确认弹窗 ====================
  // ---------- 3.1 运行状态 ----------
  let side = null, btn = null, scrim = null, edgeT = null, nav = null, navU = null, navD = null
  let mo = null, mo2 = null, bt = 0, ut = 0, morphT = 0, spinT = 0
  let boxes = {}, extras = [], live = true, spinNext = false
  // 侧边栏「设置」折叠栏的展开状态：只记在这次打开期间，刷新后收起
  const openMem = {}
  const errs = e => { console.error('[侧边栏]', e); toast('操作失败：' + why(e), 'error', { timeOut: 8000 }) }
  const safe = fn => (...a) => Promise.resolve().then(() => fn(...a)).catch(errs)
  const SW = (attrs, ck, dis) => `<label class="ts-sw"><input type="checkbox" ${attrs}${ck ? ' checked' : ''}${dis ? ' disabled' : ''}><i></i></label>`
  // 页面底部的渐隐条
  const FD = '<div class="fd"></div>'
  // 标题行：t 大标题；o.l 左边的按钮（日月），o.pre 紧贴标题左边的按钮，o.r 右边的小字（版本号）
  const hd = (t, o) => { o = o || {}; return `<div class="hd"><span class="hl">${o.l || ''}</span><span class="hm">${o.pre || ''}<b class="ht">${esc(t)}</b></span><span class="hr">${o.r || ''}</span></div>` }
  // 标题位置的切换开关：a 左边、b 右边，i 是当前那一边（0 左、1 右）。当前的用主题色，另一个灰色；o 和 hd 一样
  const hdSeg = (a, b, i, o) => { o = o || {}; return `<div class="hd sg"><span class="hl">${o.l || ''}</span><span class="hm"><span class="seg" data-seg data-i="${i ? 1 : 0}"><i class="kn"></i><b data-sv="0">${esc(a)}</b><b data-sv="1">${esc(b)}</b></span></span><span class="hr">${o.r || ''}</span></div>` }
  // 内容左右滑动：toNext 为真时旧内容往左滑出、新内容从右边进来，反过来就反方向；旧内容滑出后调用 fn 换内容
  function slide(el, toNext, fn) {
    if (!el) { if (fn) fn(); return }
    clearTimeout(el.__sl)
    el.classList.remove('tsl-ol', 'tsl-or', 'tsl-ir', 'tsl-il'); void el.offsetWidth
    el.classList.add(toNext ? 'tsl-ol' : 'tsl-or')
    el.__sl = setTimeout(() => {
      el.classList.remove('tsl-ol', 'tsl-or')
      try { if (fn) fn() } catch (e) { errs(e) }
      void el.offsetWidth
      el.classList.add(toNext ? 'tsl-ir' : 'tsl-il')
      el.__sl = setTimeout(() => el.classList.remove('tsl-ir', 'tsl-il'), 260)
    }, 150)
  }

  // ---------- 3.2 日月按钮：切换时转一圈（侧边栏、编辑方案、编辑侧边栏美化共用） ----------
  function spinOnce() { spinNext = true; clearTimeout(spinT); spinT = setTimeout(() => { spinNext = false }, 900) }
  function dnPaint(el, n) {
    if (!el) return
    const k = n ? 'n' : 'd'
    if (el.dataset.k === k && el.firstElementChild) return
    el.dataset.k = k
    el.innerHTML = n ? MOON : SUN
    if (spinNext && el.firstElementChild) el.firstElementChild.classList.add('spin')
  }

  // ---------- 3.3 页面层：所有页面共用一套，盖在侧边栏上面，侧边栏不关 ----------
  // layer(id, cls, bind) 取得一个页面；第一次取时才建，bind(el) 在这时绑一次事件
  // 同名的元素不是这个脚本建的（比如旧脚本留下的）：先删掉再建，免得用上别人的页面
  // lyOpen(el, back) 推到最上层；back 是点 × 或空白处时调用的函数（可以先问要不要保存，再自己关）
  // lyClose(el, after) 推回去，动画播完后调用 after
  const LAYERS = []   // [{ el, back }]，最后一个在最上面
  let dim = null
  function layer(id, cls, bind) {
    let el = D.getElementById(id)
    if (el && el.__tsL) return el
    if (el) el.remove()
    el = D.createElement('div'); el.id = id; el.className = 'tsw' + (cls ? ' ' + cls : ''); el.__tsL = 1
    // 在页面里打字时不触发酒馆的快捷键（搬进来的酒馆原来的内容除外）
    el.addEventListener('keydown', e => { if (!(e.target.closest && e.target.closest('.nat'))) e.stopPropagation() })
    // 大图读不出来时换成 data-fb 里的备用图
    el.addEventListener('error', e => { const i = e.target; if (i && i.tagName === 'IMG' && i.dataset.fb) { const f = i.dataset.fb; delete i.dataset.fb; i.src = f } }, true)
    D.body.appendChild(el)
    if (bind) bind(el)
    return el
  }
  const lyAt = el => LAYERS.findIndex(x => x.el === el)
  const lyOn = el => !!el && lyAt(el) >= 0
  function lyPaint() {
    const n = LAYERS.length
    LAYERS.forEach((x, i) => x.el.style.setProperty('z-index', String(Z_LAYER + 10 * (i + 1)), 'important'))
    if (dim) { dim.style.setProperty('z-index', String(Z_LAYER + 10 * n - 5), 'important'); dim.classList.toggle('on', n > 0) }
    root.classList.toggle('ts-ly', n > 0)
    syncBtn()
  }
  function lyOpen(el, back) {
    if (!el) return
    const i = lyAt(el); if (i >= 0) LAYERS.splice(i, 1)
    LAYERS.push({ el, back })
    clearTimeout(el.__t); el.classList.remove('out'); el.classList.add('on')
    lyPaint()
  }
  function lyClose(el, after) {
    const i = lyAt(el); if (i < 0) return false
    LAYERS.splice(i, 1)
    el.classList.remove('on'); el.classList.add('out')
    clearTimeout(el.__t); el.__t = setTimeout(() => { el.classList.remove('out'); if (after) after() }, 260)
    lyPaint()
    return true
  }
  // 右上角的 × 和空白处：只关最上面一层；页面全部关掉后，下面的侧边栏还在
  async function lyBack() {
    const top = LAYERS[LAYERS.length - 1]; if (!top) return
    try { if (top.back) await top.back(); else lyClose(top.el) } catch (e) { errs(e) }
  }

  // ---------- 3.4 把酒馆原来的内容搬进页面，关掉时原样搬回去（原位置留一个记号） ----------
  const moved = {}
  function take(el, into, key) {
    if (!el || el.__tsm || !el.parentNode) return
    const m = D.createComment('ts'); el.parentNode.insertBefore(m, el)
    el.__tsm = m; (moved[key] = moved[key] || []).push(el); into.appendChild(el)
  }
  function giveBack(key) {
    for (const k of key ? [key] : Object.keys(moved)) for (const el of (moved[k] || []).splice(0)) {
      const m = el.__tsm; delete el.__tsm
      if (m && m.parentNode) m.parentNode.replaceChild(el, m)
    }
  }

  // ---------- 3.5 拖动：按住三道横线上下拖动排序；输入框下面的拖动条也用这个 ----------
  // dragBegin(e, it, o)：o.rows() 可以换位置的行；o.move(y, x) 自己处理移动；o.done() 松手后；o.bare 不加半透明
  let drag = null
  function dragBegin(e, it, o) {
    e.preventDefault()
    drag = Object.assign({ it }, o)
    if (!drag.bare) it.classList.add('drag')
    try { e.target.setPointerCapture(e.pointerId) } catch (er) {}
  }
  function dragSwap(it, rows, y) {
    for (const o of rows) {
      if (o === it || o.hidden || o.offsetParent === null) continue
      const r = o.getBoundingClientRect()
      if (y > r.top && y < r.bottom) { o.parentElement.insertBefore(it, y < r.top + r.height / 2 ? o : o.nextSibling); return }
    }
  }
  function dragMove(e) {
    if (!drag) return
    e.preventDefault()
    if (drag.move) drag.move(e.clientY, e.clientX); else if (drag.rows) dragSwap(drag.it, drag.rows(), e.clientY)
  }
  function dragEnd() {
    if (!drag) return
    const d = drag; drag = null
    d.it.classList.remove('drag')
    if (d.done) d.done()
  }
  // 输入框下面的拖动条：按住上下拖，改变上面输入框的高度
  function vszDown(e) {
    const g = e.target.closest && e.target.closest('.tsw .vsz'); if (!g) return
    const p = g.previousElementSibling, ta = p && (p.tagName === 'TEXTAREA' ? p : p.querySelector('textarea')); if (!ta) return
    e.stopPropagation()
    const y0 = e.clientY, h0 = ta.offsetHeight
    dragBegin(e, g, { bare: true, move: y => { ta.style.height = Math.max(80, h0 + y - y0) + 'px' } })
  }
  // 重命名的输入框（.fi.ren）：回车保存，Esc 取消；都是让输入框失去焦点，由各页面的 focusout 处理
  function renKeyDown(e) {
    const t = e.target; if (!t.matches || !t.matches('.tsw .fi.ren')) return
    if (e.key === 'Enter') { e.preventDefault(); t.blur() }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); t.dataset.cancel = '1'; t.blur() }
  }

  // ---------- 3.6 确认弹窗：浏览器原生对话框，在最上层，从屏幕顶部推下来 ----------
  // o = { title, info, sws: [{ k, zh, on }] 上面的开关, wlBy 控制下面列表的开关, cap 列表标题, items: [{ n, why }] 逐条列出的名字,
  //       input 输入框的默认值, ph 输入框提示, choose: [名字] 点一下就选中, ok, no（写 null 时不显示取消按钮）, pri 确认按钮用主题色 }
  // items 带 why 的只显示原因、不能勾选
  // 点确认返回 { pick 勾上的名字, sw { 开关: 是否打开 }, val 输入框的内容 }；choose 点中一项返回 { val }；点取消返回 false；点空白处或返回键返回 null
  // 连着弹两个窗口时（比如先选「删除」，再确认）：上一个收起的动画还没播完，新的窗口会取消掉它，免得被一起关掉
  let cf = null, cfRes = null, cfList = []
  function cfMake() {
    if (cf) return
    cf = D.createElement('dialog'); cf.id = 'ts-cf'; D.body.appendChild(cf)
    cf.addEventListener('click', e => {
      const t = e.target
      if (t === cf) return cfClose(null)
      const ch = t.closest && t.closest('[data-ch]'); if (ch) return cfClose({ val: ch.dataset.ch, pick: [], sw: {} })
      const b = t.closest && t.closest('[data-cf]'); if (!b) return
      if (b.dataset.cf === 'no') return cfClose(false)
      const sw = {}; $$('[data-ws]', cf).forEach(x => { sw[x.dataset.ws] = x.checked })
      const i = $('[data-ci]', cf)
      cfClose({ pick: cfListOff() ? [] : $$('[data-cb]', cf).filter(x => x.checked).map(x => cfList[+x.dataset.cb]), sw, val: i ? i.value.trim() : '' })
    })
    cf.addEventListener('change', cfDim)
    cf.addEventListener('input', e => {
      if (!e.target.matches('[data-cq]')) return
      const q = e.target.value.trim().toLowerCase()
      $$('[data-ch]', cf).forEach(x => { x.hidden = !!q && !x.dataset.ch.toLowerCase().includes(q) })
    })
    cf.addEventListener('keydown', e => {
      e.stopPropagation()
      if (e.key === 'Enter' && e.target.matches('[data-ci]')) { e.preventDefault(); const b = $('[data-cf="ok"]', cf); if (b) b.click() }
    })
    cf.addEventListener('cancel', e => { e.preventDefault(); cfClose(null) })
  }
  function cfClose(v) {
    if (!cf) return
    const r = cfRes, el = cf; cfRes = null
    el.classList.add('out')
    clearTimeout(el.__t)
    el.__t = setTimeout(() => { el.__t = 0; el.classList.remove('out'); try { if (el.open) el.close() } catch (e) {} el.removeAttribute('open') }, 240)
    if (r) r(v)
  }
  // 控制列表的开关关掉时（比如「删除世界书」）：下面的列表变灰，点不了
  const cfListOff = () => { const k = cf && cf.dataset.wlBy, s = k && $(`[data-ws="${k}"]`, cf); return !!s && !s.checked }
  function cfDim() {
    const l = cf && $('[data-wl]', cf); if (!l) return
    const off = cfListOff(); l.style.opacity = off ? '.4' : ''; l.style.pointerEvents = off ? 'none' : ''
  }
  function ask(o) {
    cfMake()
    // 上一个窗口正在收起：取消收起，接着用这个窗口
    clearTimeout(cf.__t); cf.__t = 0
    if (cfRes) { const r = cfRes; cfRes = null; r(null) }
    const items = o.items || [], sws = o.sws || []
    let i = 0
    cfList = items.filter(x => !x.why).map(x => x.n)
    const swH = sws.map(s => `<label class="it"><span class="n">${esc(s.zh)}</span>${SW(`data-ws="${esc(s.k)}"`, s.on)}</label>`).join('')
    const itH = items.map(x => x.why
      ? `<div class="it off"><span class="n" title="${esc(x.n)}">${esc(x.n)}</span><span class="w">${esc(x.why)}</span></div>`
      : `<label class="it"><span class="n" title="${esc(x.n)}">${esc(x.n)}</span>${SW(`data-cb="${i++}"`, true)}</label>`).join('')
    const chH = o.choose ? `${o.choose.length > 6 ? '<input type="search" class="fi" data-cq placeholder="搜索">' : ''}<div class="l">${o.choose.map(n => `<div class="it" data-ch="${esc(n)}"><span class="n" title="${esc(n)}">${esc(n)}</span></div>`).join('') || '<div class="i">没有可选的</div>'}</div>` : ''
    const noB = o.no === null ? '' : `<button type="button" data-cf="no">${esc(o.no || '取消')}</button>`
    cf.innerHTML = `<div class="c"><b class="t">${esc(o.title)}</b>${o.info ? `<div class="i">${esc(o.info)}</div>` : ''}
      ${o.input != null ? `<input type="text" class="fi" data-ci value="${esc(o.input)}" placeholder="${esc(o.ph || '')}">` : ''}
      ${swH ? `<div class="l">${swH}</div>` : ''}${itH ? `${o.cap ? `<div class="i">${esc(o.cap)}</div>` : ''}<div class="l" data-wl>${itH}</div>` : ''}${chH}
      <div class="r">${noB}${o.choose ? '' : `<button type="button" class="${o.pri ? 'pri' : 'bad'}" data-cf="ok">${esc(o.ok || '删除')}</button>`}</div></div>`
    cf.classList.toggle('pri', !!o.pri)
    cf.dataset.wlBy = o.wlBy || ''
    cfDim()
    cf.classList.remove('out')
    if (!cf.open) { try { cf.showModal() } catch (e) { cf.setAttribute('open', '') } }
    const inp = $('[data-ci]', cf); if (inp) setTimeout(() => { inp.focus(); inp.select() }, 60)
    return new Promise(r => { cfRes = r })
  }
  // 「保存修改」：返回 save 保存、drop 不保存、stay 点了空白处或返回键，留在原地
  async function askSave(info) {
    const r = await ask({ title: '保存修改', info: info || '这一页有改动还没保存。', ok: '保存', no: '不保存', pri: true })
    return r ? 'save' : r === false ? 'drop' : 'stay'
  }

  // ---------- 3.7 装载和卸下 ----------
  const fOffs = []
  const fOn = (t, ty, fn, o) => { t.addEventListener(ty, fn, o); fOffs.push(() => t.removeEventListener(ty, fn, o)) }
  function frameMount() {
    dim = D.createElement('div'); dim.id = 'ts-dim'
    dim.addEventListener('click', () => { lyBack() })
    D.body.appendChild(dim)
    fOn(D, 'pointerdown', vszDown, true)
    fOn(D, 'pointermove', dragMove, { capture: true, passive: false })
    fOn(D, 'pointerup', dragEnd, true)
    fOn(D, 'pointercancel', dragEnd, true)
    fOn(D, 'keydown', renKeyDown, true)
  }
  function frameOff() {
    fOffs.splice(0).forEach(f => { try { f() } catch (e) {} })
    giveBack()
    LAYERS.splice(0); drag = null
    if (cfRes) { const r = cfRes; cfRes = null; r(null) }
    if (cf) { try { if (cf.open) cf.close() } catch (e) {} cf.remove(); cf = null }
    $$('.tsw').forEach(el => el.remove())
    if (dim) dim.remove(); dim = null
    root.classList.remove('ts-ly')
  }

  // ==================== 4. 读取酒馆的数据 ====================
  // ---------- 4.1 角色和用户 ----------
  // avBust：换了头像后加在图片地址后面，免得读到旧的缓存
  let avBust = Date.now()
  const bust = u => u ? u + (u.includes('?') ? '&' : '?') + 't=' + avBust : u
  const thumb = (t, f) => `/thumbnail?type=${t}&file=${encodeURIComponent(f)}&t=${avBust}`
  // 方形头像：编辑页裁剪头像时存下的方形图，记在 S().sqav 里（角色是「c:文件名」，用户是「u:文件名」）
  // 各处的圆形头像优先用它；长方形图就是角色卡 / 人设头像文件本身
  function sqImg(k, file) { return (file && (S().sqav || {})[(k === 'user' ? 'u:' : 'c:') + file]) || '' }
  function charVal() {
    const c = ctx(); if (!c) return null
    if (c.groupId) { const g = (c.groups || []).find(x => String(x.id) === String(c.groupId)); return g ? { name: g.name, group: true } : null }
    const ch = c.characters && c.characters[c.characterId]
    if (!ch) return null
    return { name: ch.name, key: ch.avatar, av: '/thumbnail?type=avatar&file=' + encodeURIComponent(ch.avatar) }
  }
  // 当前用户人设按头像文件名认，不按名字认：同名的人设可以有好几个，按名字找只会找到第一个
  // psCurAv 是本扩展刚切换到的人设，psModAv 是酒馆 personas 模块里当前生效的人设
  let psCurAv = '', psModAv = ''
  async function psModSync() {
    try {
      const m = await stMod('personas.js')
      if (m && typeof m.user_avatar === 'string' && m.user_avatar) {
        if (psCurAv && m.user_avatar !== psCurAv) psCurAv = ''
        psModAv = m.user_avatar
      }
    } catch (e) {}
    return psModAv
  }
  // 用户头像：读当前生效的用户人设，读不到再看用户设定页里选中的那个
  function userAvFile() {
    const c = ctx(); if (!c) return ''
    const pu = c.powerUserSettings || {}, ps = pu.personas || {}
    const valid = f => typeof f === 'string' && f.trim() && (!Object.keys(ps).length || f in ps)
    const pick = [psCurAv, psModAv, c.user_avatar, c.userAvatar, W.user_avatar]
    const sel = $('#user_avatar_block .avatar-container.selected'); if (sel) pick.push(sel.getAttribute('imgfile'))
    try { if (c.chatMetadata && c.chatMetadata.persona) pick.push(c.chatMetadata.persona) } catch (e) {}
    if (pu.default_persona) pick.push(pu.default_persona)
    const found = pick.find(valid); if (found) return found
    // 按名字兜底只在同名只有一个时才成立；同名多个时宁可不知道，也不能认错成第一个
    const byName = Object.keys(ps).filter(k => ps[k] === c.name1)
    return byName.length === 1 ? byName[0] : ''
  }
  function userVal() {
    const c = ctx(), f = userAvFile()
    return { name: (c && c.name1) || '', av: f ? '/thumbnail?type=persona&file=' + encodeURIComponent(f) + '&t=' + avBust : '' }
  }

  // ---------- 4.2 API：配置名和模型名 ----------
  function modelName() {
    const c = ctx(); if (!c) return ''
    if (c.mainApi === 'openai') {
      try { if (typeof c.getChatCompletionModel === 'function') { const m = c.getChatCompletionModel(); if (m) return m } } catch (e) {}
      try {
        const s = c.chatCompletionSettings
        if (s) { const src = s.chat_completion_source; const m = src === 'custom' ? s.custom_model : src === 'makersuite' ? s.google_model : s[src + '_model']; if (m) return m }
      } catch (e) {}
      for (const sel of ['#custom_model_id', '#model_custom_select']) { const el = $(sel); if (el && el.value) return el.value }
    }
    return c.onlineStatus || ''
  }
  // 配置名：先找 API 页里保存的配置（平台和地址都对得上，第 20 章），找不到再读酒馆的连接配置
  function apiVal() {
    const c = ctx(); let prof = ''
    try { const p = apCur(); if (p) prof = p.name } catch (e) {}
    if (!prof) { try { const cm = c.extensionSettings.connectionManager; const p = cm && (cm.profiles || []).find(x => x.id === cm.selectedProfile); prof = p ? p.name : '' } catch (e) {} }
    if (!prof) { const o = $('#connection_profiles option:checked'); if (o && o.value) prof = o.textContent.trim() }
    const st = c && c.onlineStatus
    const ok = !!st && st !== 'no_connection'
    return { prof, model: ok ? String(modelName() || '') : '', ok }
  }

  // ---------- 4.3 预设、美化、世界书 ----------
  function presetVal() {
    const c = ctx(); if (!c) return ''
    try { const n = c.getPresetManager().getSelectedPresetName(); if (n) return n } catch (e) {}
    const s = PRESET_SEL[c.mainApi]; const o = s && $(s + ' option:checked')
    return o ? o.textContent.trim() : ''
  }
  function themeVal() {
    const c = ctx()
    return (c && c.powerUserSettings && c.powerUserSettings.theme) || ($('#themes') && $('#themes').value) || ''
  }
  // 现在启用的世界书：全局、角色（主世界书和附加世界书）、聊天
  function worldBooks() {
    const c = ctx(), TH = W.__moliTH, out = []
    const add = (n, src) => { n = n && String(n).trim(); if (n && !out.some(x => x.n === n)) out.push({ n, src }) }
    let ok = false
    try { (TH.getGlobalWorldbookNames() || []).forEach(n => add(n, '全局')); ok = true } catch (e) {}
    if (!ok) $$('#world_info option:checked').forEach(o => add(o.textContent, '全局'))
    const ch = c && !c.groupId && c.characters && c.characters[c.characterId]
    if (ch) {
      ok = false
      try { const r = TH.getCharWorldbookNames('current'); add(r.primary, '角色'); (r.additional || []).forEach(n => add(n, '角色')); ok = true } catch (e) {}
      if (!ok) add(ch.data && ch.data.extensions && ch.data.extensions.world, '角色')
    }
    ok = false
    try { add(TH.getChatWorldbookName('current'), '聊天'); ok = true } catch (e) {}
    if (!ok) add(c && c.chatMetadata && c.chatMetadata.world_info, '聊天')
    return out
  }

  // ---------- 4.4 顶栏面板：找到按钮、图标、名称 ----------
  function findBox(sels) {
    const holder = $('#top-settings-holder'); if (!holder) return null
    for (const s of sels) {
      let b = $(s)
      while (b && b.parentElement !== holder) b = b.parentElement
      if (b) return b
    }
    return null
  }
  // 侧边栏条目的图标：读顶栏按钮的图标（美化里换过的图标也读得到）
  function iconOf(box) {
    const ic = box.querySelector('.drawer-icon') || box.querySelector('[class*="fa-"]')
    if (!ic) return '<i class="ts-ico fa-solid fa-puzzle-piece"></i>'
    const cls = [...ic.classList].filter(x => /^fa-/.test(x))
    if (!cls.some(x => /^fa-(solid|regular|brands)$/.test(x))) cls.unshift('fa-solid')
    let g = ''
    try { const ct = W.getComputedStyle(ic, '::before').content; if (/^["'].{1,2}["']$/.test(ct)) g = ct.slice(1, -1) } catch (e) {}
    return `<i class="ts-ico ${esc(cls.join(' '))}"${g ? ` data-g="${esc(g)}"` : ''}></i>`
  }
  function labelOf(box) {
    const ic = box.querySelector('.drawer-icon')
    const t = (ic && ic.title) || box.title || ((box.querySelector('[title]') || {}).title) || box.textContent.trim()
    return (t || '扩展按钮').slice(0, 20)
  }
  function clickOf(box) { return box.querySelector('.drawer-toggle') || box.querySelector('[role="button"], button, .menu_button') || box }

  // ==================== 5. 配色方案 ====================
  // ---------- 5.1 默认方案：8 套，每套有白天和夜晚各 5 种颜色、字体、两组尺寸；最多 8 套 ----------
  const PAL_KEYS = [['bg', '背景'], ['bub', '气泡'], ['theme', '主题'], ['font', '文字'], ['acc', '着重']]
  const SCH_MAX = 8
  const SCH_DEF = [
    { n: '默认', day: { bg: '#F5F5F7', bub: '#FFFFFF', theme: '#3A3A3C', font: '#1C1C1E', acc: '#E2E2E6' }, night: { bg: '#0E0E0E', bub: '#000000', theme: '#D8D8D8', font: '#E8E8E8', acc: '#2A2A2A' } },
    { n: '奶咖', day: { bg: '#F4EEE6', bub: '#FFFDF9', theme: '#8A6A4C', font: '#3B3128', acc: '#E9DDCF' }, night: { bg: '#1D1815', bub: '#000000', theme: '#C9A784', font: '#EDE4DA', acc: '#3A2F26' } },
    { n: '绯红', day: { bg: '#F7EEEE', bub: '#FFFFFF', theme: '#B23A48', font: '#3A2526', acc: '#F2D9DB' }, night: { bg: '#1E1414', bub: '#000000', theme: '#E07A86', font: '#F0E2E3', acc: '#3D2427' } },
    { n: '蜜橘', day: { bg: '#F8F0E8', bub: '#FFFFFF', theme: '#D9742B', font: '#3D2C20', acc: '#F5DECB' }, night: { bg: '#1E1712', bub: '#000000', theme: '#F0A060', font: '#F0E5DA', acc: '#3D2A1C' } },
    { n: '杏黄', day: { bg: '#F8F4E6', bub: '#FFFFFF', theme: '#C99A2E', font: '#3A3220', acc: '#F2E8C4' }, night: { bg: '#1D1A12', bub: '#000000', theme: '#E6C066', font: '#EFE8D6', acc: '#3A3320' } },
    { n: '草绿', day: { bg: '#F0F3EC', bub: '#FFFFFF', theme: '#5E7A4E', font: '#2D3528', acc: '#DDE6D3' }, night: { bg: '#151A15', bub: '#000000', theme: '#9DB88A', font: '#E2E9DD', acc: '#27321F' } },
    { n: '湖蓝', day: { bg: '#EDF3F6', bub: '#FFFFFF', theme: '#3F7A99', font: '#233038', acc: '#D6E6EE' }, night: { bg: '#12191D', bub: '#000000', theme: '#7FB5D1', font: '#DEE9EF', acc: '#1F3039' } },
    { n: '烟紫', day: { bg: '#F1EEF7', bub: '#FFFFFF', theme: '#6B5B95', font: '#2F2A3D', acc: '#E1DCF0' }, night: { bg: '#18151F', bub: '#000000', theme: '#A99BD1', font: '#E6E1F2', acc: '#2E2840' } },
  ]
  // 旧版的 6 套配色：第一次运行时，按名字把改过的颜色搬过来
  const OLD_PALS = ['默认', '雾粉', '灰蓝', '抹茶', '奶咖', '夜紫']
  function schemes() {
    const s = S()
    if (!Array.isArray(s.schemes) || !s.schemes.length) {
      const mes = Object.assign({}, MES_DEF, s.mes || {}), pop = Object.assign({}, POP_DEF, s.pop || {})
      const ed = (s.pal2 || {}).edits || {}
      s.schemes = SCH_DEF.map(d => {
        const o = { id: uid(), n: d.n, day: Object.assign({}, d.day), night: Object.assign({}, d.night), font: '', mes: Object.assign({}, mes), pop: Object.assign({}, pop), pin: false }
        const i = OLD_PALS.indexOf(d.n)
        if (i >= 0 && ed[i]) { Object.assign(o.day, ed[i].day); Object.assign(o.night, ed[i].night) }
        return o
      })
      const hit = s.schemes.find(x => x.n === OLD_PALS[(s.pal2 || {}).cur])
      s.schCur = (hit || s.schemes[0]).id
      save()
    }
    return s.schemes
  }
  const schOf = id => schemes().find(x => x.id === id) || null
  const schCur = () => { const l = schemes(); return l.find(x => x.id === S().schCur) || l[0] }

  // ---------- 5.2 颜色换算 ----------
  const hex2rgb = h => { h = String(h).replace('#', ''); if (h.length === 3) h = h.split('').map(x => x + x).join(''); const n = parseInt(h, 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255] }
  const rgb2hex = a => '#' + a.map(x => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('').toUpperCase()
  const mix = (a, b, t) => { const x = hex2rgb(a), y = hex2rgb(b); return rgb2hex(x.map((v, i) => v + (y[i] - v) * t)) }
  const rgbs = h => hex2rgb(h).join(',')
  const rgba = (h, a) => `rgba(${rgbs(h)},${a})`
  const lum = h => { const [r, g, b] = hex2rgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255 }
  const okHex = v => /^#[0-9a-f]{6}$/i.test(String(v).trim())
  function hex2hsl(hex) {
    const [r, g, b] = hex2rgb(hex).map(x => x / 255)
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
    let h = 0, s = 0
    const l = (mx + mn) / 2
    if (mx !== mn) {
      const d = mx - mn
      s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn)
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
      h *= 60
    }
    return [Math.round(h), Math.round(s * 100), Math.round(l * 100)]
  }
  function hsl2hex(h, s, l) {
    s /= 100; l /= 100
    const k = n => (n + h / 30) % 12
    const a = s * Math.min(l, 1 - l)
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
    return rgb2hex([f(0), f(8), f(4)].map(x => x * 255))
  }

  // ---------- 5.3 生成配色并写入页面 ----------
  // palPreview：编辑方案、编辑侧边栏美化时预览用，{ data 方案, m 'day' 或 'night' }
  let edState = null, palPreview = null, palRaf = 0
  // 背景：聊天区底色、侧边栏、各页面；主题：关键按钮和开关；文字：全局字色
  // 着重：引用内容的底色（--ts-q，自带 50% 透明度），侧边栏手指图标也用它（--ts-acc，不透明）
  // 字体：主题设置页里选中的字体标签（第 22.4 节），选了就盖过美化里的字体；方案里以前存的字体不再使用
  function palCss(c, n, font) {
    const B = c.bg, F = c.font, A = c.theme, Wh = '#FFFFFF', K = '#000000'
    const sec = n ? mix(B, Wh, .03) : mix(B, Wh, .6)
    const ter = n ? mix(B, Wh, .08) : mix(B, K, .035)
    const ln = n ? mix(B, Wh, .15) : mix(B, K, .08)
    const ls = n ? mix(B, Wh, .21) : mix(B, K, .145)
    const st = n ? mix(F, Wh, .6) : mix(F, K, .6)
    const t2 = mix(F, B, .35), t3 = mix(F, B, .6)
    const onA = lum(A) > .55 ? '#000000' : '#FFFFFF'
    const fn = String(font || '').replace(/["\\;{}<>]/g, '').trim()
    const ff = fn ? `--font-main:"${fn}",system-ui,sans-serif;--font-display:"${fn}",system-ui,sans-serif;--mainFontFamily:"${fn}",system-ui,sans-serif;` : ''
    return `html.ts-on{${ff}--notes-bg:${B};--notes-bg-secondary:${sec};--notes-bg-tertiary:${ter};--notes-line:${ln};--notes-line-strong:${ls};
--notes-text-primary:${F};--notes-text-secondary:${t2};--notes-text-tertiary:${t3};
--ts-strong:${st};--ts-text2:${F};--ts-muted:${mix(F, B, .4)};--ts-name:${mix(F, B, .3)};--ts-dash:${rgba(mix(F, B, .5), .7)};
--ts-accent:${A};--ts-on-accent:${onA};--ts-accent-soft:${rgba(A, .18)};--ts-accent-rgb:${rgbs(A)};
--ts-bg-rgb:${rgbs(B)};--ts-glass:${rgba(B, .92)};--ts-bgc:${B};--ts-bub-rgb:${rgbs(c.bub)};--ts-q:${rgba(c.acc, .5)};--ts-acc:${c.acc};
--SmartThemeBodyColor:${F}!important;--SmartThemeEmColor:${st}!important;--SmartThemeUnderlineColor:${t2}!important;--SmartThemeQuoteColor:${F}!important;
--SmartThemeBlurTintColor:${rgba(B, .94)}!important;--SmartThemeUserMesBlurTintColor:${rgba(c.bub, .2)}!important;--SmartThemeBotMesBlurTintColor:${rgba(c.bub, .2)}!important}`
  }
  // 着重引用内容（编辑方案里「着重」下面的开关，默认打开）
  // 打开：聊天正文里的引用内容用着重色做底色（50% 透明度）；这条样式的优先级很低，美化里给引用写了样式的，以美化为准
  // 关掉：引用内容和正文一样，美化里写的引用样式也盖掉
  function quoteCss(on) {
    if (on) return ':where(html.ts-on #chat .mes_text) q{background-color:var(--ts-q);border-radius:6px;padding:1px 4px;-webkit-box-decoration-break:clone;box-decoration-break:clone}\n'
    return 'html.ts-on{--ts-q:transparent}\n' +
      'html.ts-on body #chat .mes_text q{background:none!important;color:inherit!important;font-style:inherit!important;font-weight:inherit!important;text-decoration:inherit!important;padding:0!important;border:none!important;box-shadow:none!important}\n'
  }
  // 选中了字体：整个界面的文字直接设成这个字体（手机上有些地方不走字体变量，只改变量换不过来）
  // 图标、代码块、色号、写 CSS 的输入框保持原来的字体
  function fontAll(font) {
    const fn = String(font || '').replace(/["\\;{}<>]/g, '').trim(); if (!fn) return ''
    const skip = ':not(i):not([class*="fa-"]):not([class*="icon"]):not(code):not(pre):not(kbd):not(samp):not(.hx):not(.hxi):not([data-tcss]):not([data-fc]):not(#customCSS)'
    return `html.ts-on body,html.ts-on body *${skip}{font-family:"${fn}",system-ui,sans-serif!important}\n` +
      'html.ts-on body pre *,html.ts-on body code *{font-family:var(--font-mono,monospace)!important}\n'
  }
  // 字体标签的 CSS 码（@import、@font-face）放在最前面：@import 必须在这一段样式的开头才生效
  function applyPal() {
    let st = $('#ts-pal')
    if (!st) { st = D.createElement('style'); st.id = 'ts-pal'; D.head.appendChild(st) }
    const pv = palPreview, sc = pv ? pv.data : schCur()
    const n = pv && pv.m ? pv.m === 'night' : isNight(), fam = fontFam()
    const css = fontCssText() + fontAll(fam) + palCss(n ? sc.night : sc.day, n, fam) + '\n' + quoteCss(sc.qOn !== false)
    if (st.textContent !== css) st.textContent = css
  }
  const palLater = () => { if (!palRaf) palRaf = W.requestAnimationFrame(() => { palRaf = 0; applyPal() }) }

  // ---------- 5.4 方案的操作：主题设置页（第 22 章）和编辑方案页共用 ----------
  // 方案有变化时：刷新侧边栏和主题设置页里的方案列表
  const schPing = () => { update(); secList('sc') }
  function schUse(id) {
    if (!schOf(id)) return
    S().schCur = id; save(); applyPal(); applyMes(); applyPop(); schPing()
  }
  function schUnique(n) {
    const all = new Set(schemes().map(x => x.n)); if (!all.has(n)) return n
    let x = n + ' 副本', i = 2; while (all.has(x)) x = `${n} 副本 ${i++}`
    return x
  }
  // 新建：照着 base（没给就照着当前方案）复制一份；已经 8 套时不能再建
  function schNew(base) {
    const l = schemes()
    if (l.length >= SCH_MAX) { toast(`最多 ${SCH_MAX} 套方案，先删掉一套再新建`, 'warning'); return null }
    const o = Object.assign(clone(base || schCur()), { pin: false })
    o.id = uid(); o.n = schUnique(String(o.n || '新方案'))
    l.push(o); save(); schPing()
    return o
  }
  async function schDel(ids) {
    const l = schemes(), list = ids.map(schOf).filter(Boolean); if (!list.length) return false
    if (list.length >= l.length) { toast('至少要留一套方案', 'warning'); return false }
    const r = await ask({ title: list.length > 1 ? `删除 ${list.length} 套方案` : '删除方案', info: `要删除${list.map(x => `「${x.n}」`).join('、')}。删除后无法恢复。` })
    if (!r) return false
    const s = S(), gone = new Set(list.map(x => x.id))
    s.schemes = l.filter(x => !gone.has(x.id))
    if (gone.has(s.schCur)) s.schCur = s.schemes[0].id
    save(); applyPal(); applyMes(); applyPop(); schPing()
    toast('已删除', 'success')
    return true
  }
  function schRename(id, n) {
    const o = schOf(id); n = String(n || '').trim(); if (!o || !n || n === o.n) return false
    if (schemes().some(x => x !== o && x.n === n)) { toast('已经有同名的方案了', 'warning'); return false }
    o.n = n; save(); schPing(); return true
  }
  function schPin(id) { const o = schOf(id); if (!o) return; o.pin = !o.pin; save(); schPing() }
  // 导出：x 是方案的 id，或者方案本身（编辑页导出草稿）
  function schExport(x) {
    const o = typeof x === 'string' ? schOf(x) : x; if (!o) return
    const c = clone(o); delete c.id; delete c.pin
    dl(c.n, Object.assign({ type: 'tsScheme', version: 1 }, c))
  }
  // 导入：颜色不对的换成默认方案的颜色；导入后是一套新方案。「着重引用内容」没写时默认打开
  function schImport(obj, quiet) {
    if (!obj || typeof obj !== 'object' || !obj.day || !obj.night) { toast('这不是方案文件', 'warning'); return null }
    const base = SCH_DEF[0]
    const pick = (x, d) => { const o = {}; for (const [k] of PAL_KEYS) o[k] = okHex(x && x[k]) ? String(x[k]).toUpperCase() : d[k]; return o }
    const o = schNew({ n: String(obj.n || obj.name || '导入的方案'), day: pick(obj.day, base.day), night: pick(obj.night, base.night), font: String(obj.font || ''),
      mes: Object.assign({}, MES_DEF, obj.mes), pop: Object.assign({}, POP_DEF, obj.pop), qOn: obj.qOn !== false })
    if (o && !quiet) toast('已导入「' + o.n + '」', 'success')
    return o
  }

  // ---------- 6.1 页面内容 ----------
  // edState = { id, m 正在编辑白天还是夜晚, data 方案的草稿, orig 打开时的样子, base 打开时的名字, open 展开的颜色, hsl, dirty, ren 正在改名 }
  const edEl = () => layer('ts-ed', '', el => {
    for (const t of ['click', 'input', 'change']) el.addEventListener(t, onEd)
    el.addEventListener('focusout', e => {
      const t = e.target; if (!t.matches) return
      if (t.matches('[data-ename]')) edRenOk(t)
      else if (t.matches('[data-hexk]')) edHexOk(t)
    })
  })
  const edSl = (a, zh, max, v) => `<label class="hs"><span>${zh}</span><input type="range" min="0" max="${max}" step="1" value="${v}" data-hs="${a}"><b data-hsv="${a}">${v}</b></label>`
  const edRg = (g, key, zh, min, max, step, unit, v) => `<label class="rg"><span>${zh}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-esl="${g}:${key}"><b>${v}${unit}</b></label>`
  // 「着重」下面那个开关右边的小字
  const edQText = on => on ? '引用的内容用着重色做底色' : '引用的内容和正文一样'
  // 色号：去掉 #，三位的展开成六位；不是有效的色号时返回空
  const normHex = v => {
    v = String(v || '').trim().replace(/^#/, '')
    if (/^[0-9a-f]{3}$/i.test(v)) v = v.split('').map(x => x + x).join('')
    return /^[0-9a-f]{6}$/i.test(v) ? '#' + v.toUpperCase() : ''
  }
  // 三条拖动条的底色：色相是彩虹，饱和从灰到纯色，亮度从黑到白
  function edGrad() {
    const el = edEl(); if (!edState || !edState.hsl) return
    const [h, s, l] = edState.hsl
    const hl = Math.min(70, Math.max(35, l)), hs = Math.max(40, s)
    const set = (k, g) => { const r = $(`[data-hs="${k}"]`, el); if (r) r.style.setProperty('background', g, 'important') }
    set('h', `linear-gradient(90deg,${[0, 60, 120, 180, 240, 300, 360].map(x => `hsl(${x},${hs}%,${hl}%)`).join(',')})`)
    set('s', `linear-gradient(90deg,hsl(${h},0%,${l}%),hsl(${h},100%,${l}%))`)
    set('l', `linear-gradient(90deg,#000,hsl(${h},${s}%,50%),#fff)`)
  }
  function edMode(m) { root.classList.toggle('ts-night', m === 'night'); root.classList.toggle('ts-day', m !== 'night') }
  // 预览：把真实的聊天区复制一份，缩小后放进框里。复制品用的是同一套颜色、尺寸、字体变量，调色时自己跟着变
  // 复制品去掉 id 和楼层号，免得被当成真的
  function pvStrip(el) {
    el.querySelectorAll('[id]').forEach(x => x.removeAttribute('id'))
    el.querySelectorAll('[mesid]').forEach(x => x.removeAttribute('mesid'))
    el.querySelectorAll('video,audio,iframe,canvas,textarea,input[type=file],.tsm-ck').forEach(x => x.remove())
    return el
  }
  // 聊天背景加上最下面两条消息；没有打开聊天时只显示背景和一行提示
  function pvChat(host) {
    if (!host) return
    host.innerHTML = ''
    const bg = D.createElement('div'); bg.className = 'pvbg'
    for (const id of ['#bg_custom', '#bg1']) {
      const e = $(id); if (!e) continue
      const b = W.getComputedStyle(e).backgroundImage; if (b && b !== 'none') { bg.style.backgroundImage = b; break }
    }
    host.appendChild(bg)
    const real = $('#chat')
    const list = real ? $$(':scope > .mes', real).filter(m => !m.querySelector('.welcomePanel') && m.offsetParent !== null).slice(-2) : []
    if (!list.length) { host.insertAdjacentHTML('beforeend', '<div class="pvn">打开一个聊天后，这里会显示聊天预览</div>'); return }
    const wrap = D.createElement('div'); wrap.className = 'pvi'
    const ch = D.createElement('div'); ch.id = 'chat'
    list.forEach(m => ch.appendChild(pvStrip(m.cloneNode(true))))
    wrap.style.width = (real.clientWidth || W.innerWidth) + 'px'
    wrap.appendChild(ch); host.appendChild(wrap)
  }
  // 缩小到宽度正好占满框
  function edMock() {
    for (const host of $$('.mk', edEl())) {
      const w = $('.pvi', host); if (!w) continue
      w.style.transform = `scale(${host.clientWidth / Math.max(1, parseFloat(w.style.width))})`
    }
  }
  // 从上到下：名字和图标 → 左边尺寸、右边预览（6:4） → 配色（「着重」下面是着重引用内容的开关）；最下面固定两个按钮
  function edRender() {
    const el = edEl(); if (!edState) return
    const { data, m, open, ren } = edState, c = data[m], n = m === 'night', qOn = data.qOn !== false
    const old = $('.bd', el), top = old ? old.scrollTop : 0
    const mes = Object.assign({}, MES_DEF, data.mes), pop = Object.assign({}, POP_DEF, data.pop)
    const rows = PAL_KEYS.map(([k, zh]) => {
      const v = c[k]
      let pe = ''
      if (open === k) {
        const [h, s, l] = edState.hsl
        pe = `<div class="pe">${edSl('h', '色相', 360, h)}${edSl('s', '饱和', 100, s)}${edSl('l', '亮度', 100, l)}</div>`
      }
      const qs = k === 'acc' ? `<div class="sl" style="padding:2px 6px 6px"><span class="fl">着重引用内容</span><span class="v" data-eqv>${edQText(qOn)}</span>${SW('data-eqon', qOn)}</div>` : ''
      return `<div class="crow${open === k ? ' op' : ''}" data-k="${k}"><div class="pr" data-pr="${k}"><span class="t">${zh}</span>
        <span class="hx" data-hxk="${k}" title="点击输入色号">${v}</span><i class="dot" style="background:${v}"></i><i class="fa-solid fa-chevron-right ch"></i></div>${pe}</div>${qs}`
    }).join('')
    el.innerHTML = hd('编辑方案', { l: '<button type="button" class="ib dn" data-edm="1"></button>' }) + `
      <div class="bd form">
        <div class="top">${ren ? `<input type="text" class="fi ren" data-ename value="${esc(data.n)}">` : `<span class="nm" title="${esc(data.n)}">${esc(data.n)}</span>`}
          <button type="button" class="ib" data-eda="ren" title="重命名"><i class="fa-solid fa-i-cursor"></i></button>
          <button type="button" class="ib" data-eda="exp" title="导出"><i class="fa-solid fa-file-export"></i></button>
          <button type="button" class="ib" data-eda="copy" title="复制"><i class="fa-solid fa-copy"></i></button>
          <button type="button" class="ib bad" data-eda="del" title="删除"><i class="fa-solid fa-trash-can"></i></button></div>
        <div class="mid">
          <div class="szs"><div class="cap">聊天界面尺寸</div>${SL.map(([k, zh, a, b, st, u]) => edRg('mes', k, zh, a, b, st, u, mes[k])).join('')}
            <div class="gap"></div><div class="cap">其他界面尺寸</div>${SL_POP.map(([k, zh, a, b, st, u]) => edRg('pop', k, zh, a, b, st, u, pop[k])).join('')}</div>
          <div class="mk" data-mk="chat"></div></div>
        <div><div class="cap" style="padding:0 6px 4px">配色</div><div class="lst">${rows}</div></div>
      </div>
      <div class="ft btns"><button type="button" data-eda="reset">恢复默认</button><button type="button" class="pri" data-eda="save">使用并保存</button></div>`
    const dn = $('.hd .dn', el)
    dnPaint(dn, n); dn.title = n ? '正在调夜晚，点击切到白天' : '正在调白天，点击切到夜晚'
    pvChat($('[data-mk="chat"]', el))
    W.requestAnimationFrame(edMock)
    edGrad()
    const b = $('.bd', el); if (b) b.scrollTop = top
    if (ren) { const i = $('[data-ename]', el); if (i) { i.focus(); i.select() } }
  }
  // 色号输入框：回车或点别处时，色号有效就保存，无效就恢复原来的值；按 Esc 取消（见 3.5）
  function edHexOk(i) {
    const st = edState; if (!st) return
    const k = i.dataset.hexk, hx = i.closest('.hx'), row = i.closest('.crow'), v = normHex(i.value)
    if (!i.dataset.cancel && v && v !== st.data[st.m][k]) { st.data[st.m][k] = v; st.dirty = true; palLater() }
    const cur = st.data[st.m][k]
    if (hx) hx.textContent = cur
    const dot = row && $('.dot', row); if (dot) dot.style.background = cur
    // 这种颜色的调色区正开着：三条拖动条也跟着换
    if (st.open === k) {
      const el = edEl()
      st.hsl = hex2hsl(cur)
      ;['h', 's', 'l'].forEach((x, n) => {
        const r = $(`[data-hs="${x}"]`, el); if (r) r.value = st.hsl[n]
        const b = $(`[data-hsv="${x}"]`, el); if (b) b.textContent = st.hsl[n]
      })
      edGrad()
    }
  }

  // ---------- 6.2 打开、保存、退出：改动先记在草稿里；点「使用并保存」保存，点右上角的 × 时有改动先问 ----------
  function edOpen(id) {
    const sc = schOf(id); if (!sc) return
    edState = { id, m: isNight() ? 'night' : 'day', data: clone(sc), orig: clone(sc), base: sc.n, open: null, hsl: null, dirty: false, ren: false }
    palPreview = { data: edState.data, m: edState.m }
    edMode(edState.m); applyPal(); applyMes(); applyPop()
    edRender()
    lyOpen(edEl(), edBack)
    const b = $('.bd', edEl()); if (b) b.scrollTop = 0
  }
  // 关掉：恢复成现在用的方案和日夜
  function edClose() {
    if (!lyOn(edEl())) return
    edState = null; palPreview = null; applyNight(); applyPal(); applyMes(); applyPop()
    lyClose(edEl())
    schPing()
  }
  async function edBack() {
    const st = edState; if (!st) return edClose()
    if (st.dirty) {
      const r = await askSave(`方案「${st.data.n}」有改动还没保存。`)
      if (r === 'stay') return
      if (r === 'save') edSave()
    }
    if (edState === st) edClose()
  }
  // 保存：草稿写回这套方案，并换成用这套方案
  function edSave() {
    const st = edState; if (!st) return
    const sc = schOf(st.id); if (!sc) return toast('这个方案已经被删除了', 'warning')
    Object.assign(sc, clone(st.data), { id: st.id })
    S().schCur = st.id; st.dirty = false; st.orig = clone(sc); save()
    toast('方案已保存', 'success')
  }
  // 恢复默认：内置的 8 套恢复成出厂的颜色和尺寸，字体清空，着重引用内容打开；自己建的方案恢复成打开这一页时的样子
  function edReset() {
    const st = edState; if (!st) return
    const d = SCH_DEF.find(x => x.n === st.base)
    const v = d ? { day: Object.assign({}, d.day), night: Object.assign({}, d.night), font: '', mes: Object.assign({}, MES_DEF), pop: Object.assign({}, POP_DEF), qOn: true }
      : { day: clone(st.orig.day), night: clone(st.orig.night), font: st.orig.font || '', mes: clone(st.orig.mes || MES_DEF), pop: clone(st.orig.pop || POP_DEF), qOn: st.orig.qOn !== false }
    Object.assign(st.data, v)
    st.open = null; st.dirty = true
    applyPal(); applyMes(); applyPop(); edRender()
    toast(d ? '已恢复成默认的「' + d.n + '」，点「使用并保存」才会保存' : '已恢复成打开时的样子', 'info')
  }
  function edSet(hex) {
    const { data, m, open } = edState, el = edEl()
    data[m][open] = hex; edState.dirty = true
    const row = $(`.crow[data-k="${open}"]`, el)
    if (row) { $('.dot', row).style.background = hex; $('.hx', row).textContent = hex }
    palLater()
  }
  function edRenOk(i) {
    const st = edState; if (!st || !st.ren) return
    const n = i.value.trim(), cancel = i.dataset.cancel
    if (!cancel && n && n !== st.data.n) {
      if (schemes().some(x => x.id !== st.id && x.n === n)) toast('已经有同名的方案了', 'warning')
      else { st.data.n = n; st.dirty = true }
    }
    st.ren = false; edRender()
  }

  // ---------- 6.3 页面里的操作 ----------
  function onEd(e) {
    if (!edState) return
    const t = e.target, el = edEl()
    if (e.type === 'input' || e.type === 'change') {
      // 着重引用内容：马上作用到页面和预览上
      if (t.matches('[data-eqon]')) {
        if (e.type !== 'change') return
        edState.data.qOn = t.checked; edState.dirty = true
        const v = $('[data-eqv]', el); if (v) v.textContent = edQText(t.checked)
        palLater()
        return
      }
      if (t.dataset.hs) {
        edState.hsl[{ h: 0, s: 1, l: 2 }[t.dataset.hs]] = +t.value
        const v = $(`[data-hsv="${t.dataset.hs}"]`, el); if (v) v.textContent = t.value
        edSet(hsl2hex(edState.hsl[0], edState.hsl[1], edState.hsl[2])); edGrad()
        return
      }
      // 尺寸：马上作用到页面和预览上
      if (t.dataset.esl) {
        const [g, k] = t.dataset.esl.split(':'), def = g === 'mes' ? MES_DEF : POP_DEF
        edState.data[g] = Object.assign({}, def, edState.data[g], { [k]: +t.value })
        const row = (g === 'mes' ? SL : SL_POP).find(x => x[0] === k), b = t.parentElement.querySelector('b'); if (b) b.textContent = t.value + row[5]
        edState.dirty = true
        if (g === 'mes') applyMes(); else applyPop()
      }
      return
    }
    // 日夜切换：整页渐变，图标转一圈
    if (t.closest('[data-edm]')) {
      spinOnce()
      morph(() => {
        if (!edState) return
        edState.m = edState.m === 'night' ? 'day' : 'night'
        edState.open = null; palPreview.m = edState.m
        edMode(edState.m); edRender(); applyPal()
      })
      return
    }
    // 点色号：变成输入框；正在输入时点它，调色区不展开也不收起
    const hx = t.closest('.hx[data-hxk]')
    if (hx) {
      if (hx.querySelector('input')) return
      const k = hx.dataset.hxk
      hx.innerHTML = `<input type="text" class="fi ren hxi" maxlength="7" data-hexk="${k}" value="${esc(edState.data[edState.m][k])}">`
      const i = hx.firstElementChild; i.focus(); i.select()
      return
    }
    // 点一行颜色的其他地方：展开调色，再点一次收起
    const pr = t.closest('[data-pr]')
    if (pr) {
      const k = pr.dataset.pr
      edState.open = edState.open === k ? null : k
      if (edState.open) edState.hsl = hex2hsl(edState.data[edState.m][k])
      return edRender()
    }
    const b = t.closest('[data-eda]'); if (!b) return
    const k = b.dataset.eda
    if (k === 'save') { edSave(); return edClose() }
    if (k === 'reset') return edReset()
    if (k === 'ren') { edState.ren = true; return edRender() }
    if (k === 'exp') return schExport(edState.data)
    if (k === 'copy') { const o = schNew(edState.data); if (o) toast('已复制为「' + o.n + '」', 'success'); return }
    if (k === 'del') {
      const st = edState
      schDel([st.id]).then(ok => { if (ok && edState === st) { st.dirty = false; edClose() } })
    }
  }

  // ==================== 7. 右侧边栏 ====================
  // ---------- 7.1 条目 ----------
  const FOLD = '<button type="button" class="ts-fold" data-fold="1"><i class="fa-solid fa-chevron-right"></i></button>'
  const setLine = (zh, act, ck) => `<div class="ts-line"><span class="t">${zh}</span>${SW(`data-act="${act}"`, ck)}</div>`
  // 点哪一行打开什么：角色、用户、API、预设、世界书、格式、背景、主题、扩展都打开这个脚本里的页面（第 14 章）
  function itemHtml(k) {
    // 侧边栏美化：点整行打开编辑页面（第 13 章）
    if (k === 'fx') return `<div class="ts-item"><div class="ts-head" data-fxe="1">${FX_ICO}<div class="ts-txt"><div class="ts-lab">侧边栏美化</div><div class="ts-val" data-fxv></div></div></div></div>`
    // 主题：小字是酒馆的美化名和配色方案名
    if (k === 'theme') return `<div class="ts-item"><div class="ts-head" data-open="theme">${THEME_ICO}<div class="ts-txt"><div class="ts-lab">主题</div><div class="ts-val" data-v="theme"></div></div></div></div>`
    // 设置：界面开关和三个锁定（锁定见 9.4）
    if (k === 'set') {
      const s = S()
      return `<div class="ts-item${openMem.set ? ' op' : ''}"><div class="ts-head" data-nop="1">${SET_ICO}<div class="ts-txt"><div class="ts-lab">设置</div></div>${FOLD}</div><div class="ts-extra" data-ex="set">
        ${setLine('隐藏角落按钮', 'nobtn', !!s.nobtn)}
        ${setLine('隐藏回顶回底按钮', 'nonav', !!s.nonav)}
        ${setLine('关闭回顶回底', 'navoff', !!s.navoff)}
        ${setLine('默认打开最近聊天', 'auto', s.autoRecent !== false)}
        ${setLine('美化加载页', 'ldfx', s.ldfx !== false)}
        ${setLine('切换预设时锁定 API', 'lockApi', !!s.lockApi)}
        ${setLine('切换 API 时锁定预设', 'lockPre', !!s.lockPre)}
        ${setLine('锁定聊天记录配置', 'lockChat', !!s.lockChat)}
        <div class="ts-line"><span class="t">清理缓存</span><button type="button" class="ts-cache" data-act="clearcache" title="清理缓存并刷新"><i class="fa-solid fa-broom"></i></button></div></div></div>`
    }
    const box = boxes[k]; if (!box) return ''
    const lab = ITEMS[k].lab
    // 角色和用户：右边是圆形头像
    if (k === 'char' || k === 'user') {
      return `<div class="ts-item ts-who"><div class="ts-head" data-open="${k}"><div class="ts-txt"><div class="ts-lab">${lab}</div><div class="ts-val" data-v="${k}"></div></div><span class="ts-av" data-av="${k}"></span></div></div>`
    }
    let val = '', tail = ''
    // API：左边配置名，右边模型名
    if (k === 'api') val = '<div class="ts-row2" data-v="api"></div>'
    if (k === 'preset') val = '<div class="ts-val" data-v="preset"></div>'
    if (k === 'wi') val = '<div class="ts-tags" data-v="wi"></div>'
    // 背景：行尾的开关是用角色卡做聊天背景
    if (k === 'bg') tail = SW('data-act="cardbg"', false, true)
    return `<div class="ts-item"><div class="ts-head" data-open="${k}">${iconOf(box)}<div class="ts-txt"><div class="ts-lab">${lab}</div>${val}</div>${tail}</div></div>`
  }

  // ---------- 7.2 生成整个侧边栏 ----------
  function build() {
    if (typingInSend()) return afterTyping(build)
    const holder = $('#top-settings-holder'); if (!holder || !side) return
    boxes = {}
    for (const k in ITEMS) boxes[k] = findBox(ITEMS[k].sel)
    const known = new Set(Object.values(boxes).filter(Boolean))
    extras = [...holder.children].filter(el => !known.has(el) && !el.hidden && el.style.display !== 'none' && el.tagName !== 'STYLE' && el.tagName !== 'SCRIPT')
    extras.forEach(el => el.classList.toggle('ts-hide', !el.querySelector('.drawer-toggle')))
    // 其他插件加到顶栏的按钮：插在「扩展」下面；没有「扩展」时插在「世界书」下面
    const xHtml = extras.map((el, i) => `<div class="ts-item"><div class="ts-head" data-x="${i}">${iconOf(el)}<div class="ts-txt"><div class="ts-lab">${esc(labelOf(el))}</div></div></div></div>`).join('')
    const anchor = boxes.ext ? 'ext' : 'wi'
    const grp = g => g.map(k => itemHtml(k) + (k === anchor ? xHtml : '')).join('')
    const parts = [G1, G2, G3].map(grp).filter(Boolean)
    // 侧边栏美化的底图保留下来，不随重建丢掉
    const bg = $('#tsx-bg', side)
    side.innerHTML = `<div class="ts-top"><button type="button" class="ts-dn" data-act="dn"></button><button type="button" class="ts-eye" data-act="eye"></button><button type="button" class="ts-hand" data-act="hand"></button></div>
      <div class="ts-scroll">${parts.join('<div class="ts-sep"></div>')}</div>`
    if (bg) side.insertBefore(bg, side.firstChild); else fxBgMake()
    eyePaint(false)
    fxHead(); update()
  }
  // 眼睛：打开后侧边栏的条目全部隐藏，只留顶部按钮，方便看背景和特效；触碰：打开后同样隐藏文字，可以直接擦玻璃
  const eyeOn = () => !!S().eye
  const handOn = () => !!S().hand
  const textHidden = () => eyeOn() || handOn()
  function eyePaint(blink) {
    if (!side) return
    const hidden = textHidden()
    side.classList.toggle('eye', hidden)
    const b = $('.ts-eye', side)
    if (b) {
      b.innerHTML = EYE(!hidden)
      b.title = hidden ? '显示文字' : '隐藏文字，只看画面'
      if (blink && b.firstElementChild) b.firstElementChild.classList.add('blink')
    }
    handPaint(false)
  }
  function handPaint(tap) {
    if (!side) return
    const h = handOn()
    side.classList.toggle('hand', h)
    const b = $('.ts-hand', side); if (!b) return
    if (!b.firstElementChild) b.innerHTML = HAND
    b.classList.toggle('on', h)
    b.title = h ? '关掉触碰，恢复文字和保存的擦痕' : '触碰擦玻璃：隐藏文字，擦过的地方 4 秒后起雾'
    // 放大一下：先去掉再加回，连续点也能每次都播放
    if (tap) { const s = b.firstElementChild; s.classList.remove('tap'); void s.getBoundingClientRect(); s.classList.add('tap') }
  }
  // 点眼睛：文字正被隐藏时，眼睛和触碰一起关掉；否则只打开眼睛
  function flipEye() {
    const s = S(), was = handOn()
    if (textHidden()) { s.eye = false; s.hand = false } else s.eye = true
    save(); eyePaint(true)
    if (was !== handOn()) fxResetRain()
  }
  function flipHand() { S().hand = !handOn(); save(); eyePaint(false); handPaint(true); fxResetRain() }

  // ---------- 7.3 写入文字、头像、标签（内容没变就不重写） ----------
  function setVal(k, t) { const el = side.querySelector(`[data-v="${k}"]`); if (el && el.textContent !== t) { el.textContent = t; el.title = t } }
  function setRow(k, h) { const el = side.querySelector(`[data-v="${k}"]`); if (el && el.dataset.k !== h) { el.dataset.k = h; el.innerHTML = h } }
  // API 那一行：左边配置名（先压缩，最少留一个字），右边模型名（放不下时省略前面）
  const rowHtml = (left, model) => `${left ? `<div class="ts-val l" title="${esc(left)}">${esc(left)}</div>` : ''}<div class="ts-val r" title="${esc(model)}">${esc(model)}</div>`
  function setAv(k, src, fa) {
    const el = side.querySelector(`[data-av="${k}"]`); if (!el) return
    const key = src || fa; if (el.dataset.s === key) return
    el.dataset.s = key
    el.innerHTML = src ? `<img alt="" src="${esc(src)}">` : `<i class="fa-solid ${fa}"></i>`
  }
  // 世界书标签最多两行，放不下的显示成 +N
  function fillTags(el, list) {
    if (!el) return
    const key = list.map(x => x.n + ':' + x.src).join('|')
    if (el.dataset.k === key) return
    el.dataset.k = key
    if (!list.length) { el.innerHTML = '<span class="ts-none">未启用</span>'; return }
    el.innerHTML = list.map(x => `<span class="ts-tag" title="${esc(x.src)}：${esc(x.n)}">${esc(x.n)}</span>`).join('')
    W.requestAnimationFrame(() => {
      const kids = [...el.children]; if (!kids.length) return
      const lim = kids[0].offsetTop + 40
      let cut = -1
      kids.forEach((c, i) => { if (cut < 0 && c.offsetTop >= lim) cut = i })
      if (cut < 1) return
      const n = kids.length - (cut - 1)
      kids.slice(cut - 1).forEach(c => c.remove())
      el.insertAdjacentHTML('beforeend', `<span class="ts-tag more">+${n}</span>`)
    })
  }

  // ---------- 7.4 刷新侧边栏上的内容；打开和收起 ----------
  function update() {
    if (typingInSend()) return afterTyping(update)
    if (!side) return
    const ch = charVal()
    setVal('char', ch ? ch.name : '未选择')
    setAv('char', ch && !ch.group ? (sqImg('char', ch.key) || ch.av) : '', ch && ch.group ? 'fa-users' : 'fa-user')
    const u = userVal()
    setVal('user', u.name || '未设置')
    setAv('user', sqImg('user', userAvFile()) || u.av, 'fa-user')
    const a = apiVal()
    setRow('api', a.ok ? rowHtml(a.prof, a.model || '已连接') : '<div class="ts-val ts-bad"><i class="fa-solid fa-circle-exclamation"></i>未连接</div>')
    setVal('preset', presetVal() || '—')
    setVal('theme', [themeVal(), (schCur() || {}).n].filter(Boolean).join(' · ') || '—')
    fillTags(side.querySelector('[data-v="wi"]'), worldBooks())
    const cb = side.querySelector('[data-act="cardbg"]')
    if (cb) { const ok = !!(ch && !ch.group); cb.disabled = !ok; cb.checked = ok && !!(S().cardBg || {})[ch.key] }
    const dn = side.querySelector('.ts-dn')
    if (dn) { dnPaint(dn, nightNow()); dn.title = nightNow() ? '切换到白天' : '切换到夜晚' }
    // 角色 / 用户 / API 列表开着时：列表内容变了就重画，否则只更新「当前正在用」的高亮
    pgMark()
    applyCardBg(); applyFlags(); syncBtn()
  }
  const later = () => { clearTimeout(ut); ut = setTimeout(update, 150) }
  // 打开：滑进来；收起：加上 ts-sclose 播一段推出动画，播完再去掉
  let sideT = 0
  function openSide(v) {
    const was = isOpen()
    clearTimeout(sideT)
    if (v) root.classList.remove('ts-sclose', 'ts-snt')
    else if (was) {
      root.classList.add('ts-sclose')
      sideT = setTimeout(() => {
        root.classList.add('ts-snt'); root.classList.remove('ts-sclose')
        W.requestAnimationFrame(() => W.requestAnimationFrame(() => root.classList.remove('ts-snt')))
      }, 300)
    }
    root.classList.toggle('ts-open', v); if (v) update(); syncBtn(); fxSync()
  }

  // ---------- 7.5 酒馆原来的面板：盖在侧边栏上面，关掉时先播推回动画 ----------
  function openPanel() {
    return $$('#top-settings-holder .drawer-content.openDrawer').find(el => !el.classList.contains('pinnedOpen')) || null
  }
  function closePanel() {
    const p = openPanel(); if (!p) return false
    const tg = p.closest('.drawer') && p.closest('.drawer').querySelector('.drawer-toggle')
    if (tg) tg.click()
    else { p.classList.remove('openDrawer'); p.classList.add('closedDrawer') }
    return true
  }
  function onPanelClass(recs) {
    for (const r of recs) {
      const el = r.target
      if (!el.classList || !el.classList.contains('drawer-content')) continue
      const open = el.classList.contains('openDrawer'), was = /\bopenDrawer\b/.test(r.oldValue || '')
      if (open && el.classList.contains('ts-closing')) { clearTimeout(el.__tsT); el.classList.remove('ts-closing'); continue }
      if (was && !open && !el.classList.contains('pinnedOpen')) {
        el.classList.add('ts-closing')
        clearTimeout(el.__tsT); el.__tsT = setTimeout(() => el.classList.remove('ts-closing'), 260)
      }
    }
    syncBtn()
  }

  // ---------- 7.6 右上角按钮：有页面开着时关最上面一层；没有页面时关酒馆面板；都没有时打开或收起侧边栏 ----------
  // 图标：有页面、酒馆面板或侧边栏开着时是 ×，否则是菜单。图标被别的脚本换掉时，马上画回来
  // 酒馆面板开着时加上 ts-pn：按钮放到面板上面（见 2.6）。在酒馆助手的扩展面板里打开这个脚本时，面板正开着，以前按钮被它盖住
  let btnMo = null
  function btnPaint(k) {
    btn.dataset.s = k
    btn.innerHTML = k === 'x' ? X_SVG : MENU_SVG
    btn.firstElementChild.setAttribute('data-ts', k)
    btn.title = k === 'x' ? '收起' : '菜单'
  }
  function syncBtn() {
    layoutLater()
    if (!btn) return
    const panel = !!openPanel()
    root.classList.toggle('ts-pn', panel)
    if (!btnMo || btnMo.__b !== btn) {
      if (btnMo) btnMo.disconnect()
      btnMo = new W.MutationObserver(() => { if (btn) syncBtn() }); btnMo.__b = btn
      btnMo.observe(btn, { childList: true })
    }
    const k = LAYERS.length > 0 || panel || isOpen() ? 'x' : 'm'
    const s = btn.firstElementChild
    if (btn.dataset.s === k && s && s.getAttribute('data-ts') === k) return
    btnPaint(k)
  }
  // 按下的那一刻先记下状态：松手前别的地方可能已经把面板关了
  let down = null
  const btnState = () => ({ ly: LAYERS.length > 0, panel: !!openPanel(), side: isOpen() })
  function onBtnDown() { down = btnState() }
  function onBtnClick() {
    const d = down || btnState(); down = null
    if (d.ly) return void lyBack()
    if (d.panel) return void closePanel()
    openSide(!d.side)
  }

  // ==================== 8. 日夜、尺寸、开关状态 ====================
  // ---------- 8.1 日夜切换：整页从一种配色渐变成另一种 ----------
  function morph(fn) {
    if (typeof D.startViewTransition === 'function') {
      try { D.startViewTransition(() => { fn() }); return } catch (e) {}
    }
    root.classList.add('ts-morph')
    void root.offsetWidth
    fn()
    clearTimeout(morphT); morphT = setTimeout(() => root.classList.remove('ts-morph'), 500)
  }
  function applyNight() { const n = isNight(); root.classList.toggle('ts-night', n); root.classList.toggle('ts-day', !n) }
  function flipNight() {
    spinOnce()
    morph(() => { S().night = !isNight(); save(); applyNight(); applyPal(); update(); fxSync(); secList('sc') })
  }

  // ---------- 8.2 尺寸：跟着当前方案；编辑方案时跟着草稿 ----------
  const schSize = k => { const pv = palPreview, sc = pv ? pv.data : schCur(); return (sc && sc[k]) || {} }
  // 聊天界面尺寸
  function mesOf() { return Object.assign({}, MES_DEF, schSize('mes')) }
  function applyMes() {
    const m = mesOf()
    setVar('--ts-mes-a', (1 - m.t / 100).toFixed(2))
    setVar('--ts-mes-blur', m.b + 'px')
    setVar('--ts-mes-fs', String(m.fs / 100))
    setVar('--ts-mes-mx', m.mx + 'px')
  }
  // 其他界面尺寸：透明不超过上限；边距加在页边距基础值 --ts-pad 上面
  function popOf() { const p = Object.assign({}, POP_DEF, schSize('pop')); p.t = Math.min(POP_T_MAX, +p.t || 0); return p }
  function applyPop() {
    const p = popOf()
    setVar('--ts-pop-a', (1 - p.t / 100).toFixed(2))
    setVar('--ts-pop-blur', p.b + 'px')
    setVar('--ts-pop-fs', String(p.fs / 100))
    setVar('--ts-pop-mx', p.mx + 'px')
  }

  // ---------- 8.3 设置里的开关：隐藏角落按钮、隐藏回顶回底按钮、关闭回顶回底 ----------
  function applyFlags() {
    const s = S()
    root.classList.toggle('ts-nobtn', !!s.nobtn)
    root.classList.toggle('ts-nonav', !!s.nonav)
    root.classList.toggle('ts-navoff', !!s.navoff)
  }

  // ---------- 8.4 背景开关：用角色卡图片做聊天背景；大小、截取位置、模糊、亮度每个角色单独记 ----------
  // z 大小（%），x / y 截取位置（%），b 模糊（px），l 亮度（%）
  const CB_DEF = { z: 100, x: 50, y: 50, b: 0, l: 100 }
  const cbAdjOf = key => Object.assign({}, CB_DEF, (S().cbAdj || {})[key] || {})
  function applyCardBg() {
    const ch = charVal()
    const want = ch && !ch.group && ch.key && ch.key !== 'none' && (S().cardBg || {})[ch.key]
    if (!want) { root.classList.remove('ts-cardbg'); for (const p of ['--ts-cardbg', '--ts-cbz', '--ts-cbp', '--ts-cbf']) root.style.removeProperty(p); return }
    const v = cbAdjOf(ch.key)
    setVar('--ts-cardbg', `url("/characters/${encodeURIComponent(ch.key)}"), url("${ch.av}")`)
    // 模糊时边缘会透出底色，按模糊程度再放大一点盖住
    setVar('--ts-cbz', ((v.z / 100) * (1 + v.b * .015)).toFixed(3))
    setVar('--ts-cbp', `${v.x}% ${v.y}%`)
    setVar('--ts-cbf', v.b > 0 || v.l !== 100 ? `blur(${v.b}px) brightness(${(v.l / 100).toFixed(2)})` : 'none')
    root.classList.add('ts-cardbg')
  }

  // ==================== 9. 默认打开最近聊天：打开所有角色里最近的那条聊天，每次载入页面只做一次 ====================
  // ---------- 9.1 读取时间和当前聊天（首页第 31 章也用） ----------
  function tsTime(v) {
    if (v === undefined || v === null || v === '') return 0
    if (typeof v === 'number') return v
    const s = String(v)
    let t = Date.parse(s); if (!isNaN(t)) return t
    t = Date.parse(s.replace(/\s*(\d{1,2}):(\d{2})\s*([ap]m)/i, ' $1:$2 $3')); if (!isNaN(t)) return t
    const m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:\s*@\s*(\d{1,2})h\s*(\d{1,2})m(?:\s*(\d{1,2})s)?)?/)
    if (m) return +new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0))
    return 0
  }
  const tsChatId = () => { const c = ctx(); let id = ''; try { id = typeof c.getCurrentChatId === 'function' ? c.getCurrentChatId() : c.chatId } catch (e) {} return String(id || '').replace(/\.jsonl$/, '') }
  // 打开某个角色的某条聊天（首页第 31 章也用）
  async function openChat(avatar, file) {
    const c = ctx(), f = String(file || '').replace(/\.jsonl$/, '')
    const i = (c.characters || []).findIndex(x => x && x.avatar === avatar); if (i < 0) { toast('找不到这个角色', 'warning'); return }
    if (c.groupId || String(c.characterId) !== String(i)) {
      await c.selectCharacterById(i)
      for (let w = 0; w < 50; w++) { const n = ctx(); if (!n.groupId && String(n.characterId) === String(i) && tsChatId()) break; await wait(100) }
    }
    if (f && tsChatId() !== f && typeof ctx().openCharacterChat === 'function') await ctx().openCharacterChat(f)
  }

  // ---------- 9.2 找到最近的聊天 ----------
  async function recentTop() {
    const c = ctx(); if (!c) return null
    let list = []
    try {
      const r = await post('/api/chats/recent', { max: 20 })
      let j = await r.json(); if (!Array.isArray(j)) j = Object.values(j || {})
      list = j.filter(x => x && x.file_name && (x.avatar || x.group)).map((x, i) => ({ file: String(x.file_name).replace(/\.jsonl$/, ''), avatar: x.avatar ? String(x.avatar) : '', group: x.group ? String(x.group) : '', t: tsTime(x.last_mes), i }))
    } catch (e) {}
    // 旧版本酒馆没有「最近聊天」接口：按角色和群聊的最后聊天时间找
    if (!list.length) {
      ;(c.characters || []).forEach((ch, i) => { if (ch && ch.chat && +ch.date_last_chat > 0) list.push({ file: String(ch.chat).replace(/\.jsonl$/, ''), avatar: ch.avatar, group: '', t: +ch.date_last_chat, i }) })
      ;(c.groups || []).forEach((g, i) => { if (g && g.chat_id && +g.date_last_chat > 0) list.push({ file: String(g.chat_id), avatar: '', group: String(g.id), t: +g.date_last_chat, i: 1000 + i }) })
    }
    list.sort((a, b) => (b.t - a.t) || (a.i - b.i))
    return list[0] || null
  }

  // ---------- 9.3 打开 ----------
  async function autoOpen() {
    if (W.__tsAuto) return
    W.__tsAuto = 1
    if (S().autoRecent === false) return
    // 等酒馆把角色列表读进来
    for (let n = 0; n < 40; n++) { const c = ctx(); if (c && Array.isArray(c.characters) && c.characters.length) break; await wait(250) }
    const x = await recentTop(); if (!x) return
    const c = ctx(); if (!c) return
    try {
      if (x.group) {
        if (String(c.groupId) === x.group && tsChatId() === x.file) return
        if (typeof c.openGroupChat === 'function') await c.openGroupChat(x.group, x.file)
        return
      }
      await openChat(x.avatar, x.file)
    } catch (e) { console.warn('[侧边栏] 打开最近聊天失败', e) }
  }

  // ---------- 9.4 锁定：切换预设时 API 不变；切换 API 时预设不变；每个聊天记住上次用的用户、预设、全局世界书 ----------
  // 切换预设：酒馆会把预设里存的平台和模型一起换上。打开锁定后，切换之前记下现在的 API，切完马上换回去，看起来就是 API 没变
  // 切换 API：连接配置里可能绑着预设。打开锁定后，切换之前记下现在的预设，切完如果预设变了就换回去
  let lkApi = null, lkPre = '', lkPreT = 0, lkProfAt = 0, lkBusy = false
  let preNow = '', prePrev = '', preAt = 0
  const lkOn = k => !!S()[k]
  const lkFree = () => { setTimeout(() => { lkBusy = false }, 900) }
  // 切换预设之前（酒馆发出事件时、点酒馆的预设下拉框时、这个脚本切换预设之前）
  function lkBefore() {
    if (!lkOn('lockApi') || lkBusy || Date.now() - lkProfAt < 4000) return
    const n = apNow(); lkApi = n.src ? n : null
  }
  // 把 API 换回 sn：平台、地址、模型；平台或地址变了才重新连接
  async function apKeep(sn) {
    const n = apNow(); if (!sn || !n.src) return
    if (n.src === sn.src && n.model === sn.model && n.url === sn.url) return
    lkBusy = true
    try {
      if (n.src !== sn.src) { apSet('#chat_completion_source', sn.src); await wait(300) }
      if (sn.src === 'custom') apSet('#custom_api_url_text', sn.url || '', 'input')
      else if ($('#openai_reverse_proxy')) apSet('#openai_reverse_proxy', sn.url || '', 'input')
      if (sn.model) apSet(apModelSel(sn.src), sn.model, sn.src === 'custom' ? 'input' : 'change')
      if (n.src !== sn.src || n.url !== sn.url) { await wait(150); const b = $('#api_button_openai'); if (b) b.click() }
    } catch (e) { console.warn('[侧边栏] 锁定 API 失败', e) }
    finally { lkFree(); later() }
  }
  // 预设换好以后
  function lkAfter() {
    prePrev = preNow; preNow = pLoaded(); preAt = Date.now()
    lcSoon()
    const sn = lkApi; lkApi = null
    if (!sn || lkBusy || lkPre || !lkOn('lockApi')) return
    setTimeout(() => apKeep(sn), 80)
  }
  // 点酒馆的连接配置下拉框：记下现在的预设
  function lkApiStart() {
    lkProfAt = Date.now()
    if (!lkOn('lockPre') || lkBusy) return
    lkPre = pLoaded()
    clearTimeout(lkPreT); lkPreT = setTimeout(() => { lkPre = '' }, 5000)
  }
  // 连接配置换好以后：预设变了就换回去（用斜杠命令切换时没有下拉框，就用切换前最后一次的预设）
  async function lkProfile() {
    lkProfAt = Date.now()
    const want = lkPre || (Date.now() - preAt < 3000 ? prePrev : '')
    lkPre = ''; clearTimeout(lkPreT)
    if (!lkOn('lockPre') || lkBusy || !want || pLoaded() === want || !hasTHp()) return
    lkBusy = true
    try { await TH().loadPreset(want) } catch (e) { console.warn('[侧边栏] 锁定预设失败', e) }
    finally { lkFree(); later() }
  }

  // 锁定聊天记录配置：S().lcRec[聊天] = { u 用户头像文件名, p 预设名, w 全局启用的世界书 }
  // 只记现在这个聊天（lcCurK）的设置：切换聊天的过程中酒馆会发出几个事件，这时候不记，免得记到新聊天名下
  // 切换聊天：先把正在恢复的标记打上，等恢复完（包括酒馆按角色绑定换完用户之后的第二次检查）才重新开始记
  let lcT = 0, lcBusy = false, lcTok = 0, lcCurK = '', lcPoll = 0
  const lcKey = () => {
    const c = ctx(); if (!c) return ''
    const id = tsChatId(); if (!id) return ''
    const who = c.groupId ? 'g:' + c.groupId : 'c:' + (((c.characters || [])[c.characterId] || {}).avatar || '')
    return who + '|' + id
  }
  const lcAll = () => { const s = S(); if (!s.lcRec || typeof s.lcRec !== 'object') s.lcRec = {}; return s.lcRec }
  const lcNow = () => { let w = []; try { w = wbGlob().slice().sort() } catch (e) {} return { u: userAvFile(), p: pLoaded(), w } }
  const lcSame = (a, b) => !!a && !!b && a.u === b.u && a.p === b.p && (a.w || []).join('|') === (b.w || []).join('|')
  // 记下现在这个聊天的设置：马上写进内存，停手 0.8 秒后存进设置
  function lcSoon() {
    if (!live || !lkOn('lockChat') || lcBusy) return
    const k = lcKey(); if (!k || k !== lcCurK) return
    const r = lcNow(); if (!r.u && !r.p) return
    const all = lcAll(); if (lcSame(all[k], r)) return
    all[k] = r
    clearTimeout(lcT); lcT = setTimeout(() => { lcT = 0; save() }, 800)
  }
  // 换成记录里的设置，返回换了哪几样
  async function lcApply(r) {
    const done = [], n = lcNow(), ps = pu().personas || {}
    if (r.u && r.u !== n.u && r.u in ps && (await psUse(r.u))) done.push('u')
    if (r.p && r.p !== n.p && hasTHp() && pNames().includes(r.p)) { lkBefore(); await TH().loadPreset(r.p); done.push('p') }
    if (hasTHb()) {
      const all = wbNames(), want = (r.w || []).filter(x => all.includes(x))
      if (want.join('|') !== n.w.join('|')) { await wbSetGlob(want); done.push('w') }
    }
    return done
  }
  // 打开一个聊天：有记录就换回记录里的；1.5 秒后再看一次，被酒馆按角色绑定换掉的再换回来
  async function lcRestore() {
    const my = ++lcTok
    lcBusy = true
    await wait(600)
    if (my !== lcTok) return
    const k = lcKey(); lcCurK = k
    const r = k && lkOn('lockChat') ? lcAll()[k] : null
    if (!r) { lcBusy = false; return lcSoon() }
    let done = []
    try { done = await lcApply(r) } catch (e) { console.warn('[侧边栏] 恢复聊天配置失败', e) }
    await wait(1500)
    if (my !== lcTok) return
    if (lcKey() === k) { try { (await lcApply(r)).forEach(x => { if (!done.includes(x)) done.push(x) }) } catch (e) {} }
    await wait(400)
    if (my !== lcTok) return
    lcBusy = false
    if (done.length) {
      const ps = pu().personas || {}, w = (r.w || []).filter(x => wbNames().includes(x))
      toast(`已恢复这个聊天上次的设置：用户「${ps[r.u] || r.u || '—'}」，预设「${r.p || '—'}」，世界书「${w.length ? w.join('、') : '无'}」`, 'info', { timeOut: 7000 })
    }
    later()
  }
  // 装载（第 32.1 节调用）：监听都记在 fOffs 里，卸下时一起去掉
  function lkMount() {
    try { preNow = pLoaded() } catch (e) {}
    lcCurK = lcKey()
    fOn(D, 'change', e => {
      const t = e.target; if (!live || !t || !t.id) return
      if (t.id === 'settings_preset_openai') lkBefore()
      else if (t.id === 'connection_profiles') lkApiStart()
      else if (t.id === 'world_info') lcSoon()
    }, true)
    // 在世界书页里点启用、关闭这类改动没有事件：每 3 秒看一次，变了就记下来
    lcPoll = setInterval(lcSoon, 3000)
    fOffs.push(() => { clearInterval(lcPoll); clearTimeout(lcT); lcTok++ })
    const c = ctx(), es0 = c && c.eventSource, et = (c && c.eventTypes) || {}
    if (!es0) return
    const hook = (k, f) => { if (!et[k]) return; es0.on(et[k], f); fOffs.push(() => { try { es0.removeListener(et[k], f) } catch (e) {} }) }
    hook('OAI_PRESET_CHANGED_BEFORE', lkBefore)
    hook('OAI_PRESET_CHANGED_AFTER', lkAfter)
    hook('CONNECTION_PROFILE_LOADED', () => setTimeout(lkProfile, 300))
    // 切换聊天：上一个聊天还没存的记录先存好，再恢复新聊天的
    hook('CHAT_CHANGED', () => { if (lcT) { clearTimeout(lcT); lcT = 0; save() } lcRestore() })
    for (const k of ['PERSONA_CHANGED', 'WORLDINFO_SETTINGS_UPDATED', 'MESSAGE_SENT']) hook(k, lcSoon)
  }

  // ==================== 10. 酒馆角色列表的大图：滑到附近才加载原图，原图加载失败退回缩略图 ====================
  let cgMo = null, cgIo = null, cgT = 0
  function cgLoad(img) {
    if (img.dataset.tsSrc) return
    const src = img.getAttribute('src') || ''
    const m = src.match(/[?&]file=([^&]+)/); if (!m || !/type=avatar/.test(src)) return
    let f = m[1]; try { f = decodeURIComponent(f) } catch (e) {}
    img.dataset.tsSrc = src
    img.onerror = () => { img.onerror = null; if (img.dataset.tsSrc) img.src = img.dataset.tsSrc }
    img.src = '/characters/' + encodeURIComponent(f)
  }
  function cgRestore(img) {
    delete img.dataset.tsObs
    if (!img.dataset.tsSrc) return
    img.onerror = null; img.src = img.dataset.tsSrc; delete img.dataset.tsSrc
  }
  function cgridRun() {
    const onNow = root.classList.contains('ts-cgrid')
    $$('#rm_print_characters_block .character_select .avatar img').forEach(img => {
      if (!onNow) return cgRestore(img)
      if (img.dataset.tsSrc || img.dataset.tsObs) return
      img.dataset.tsObs = '1'
      if (cgIo) cgIo.observe(img); else cgLoad(img)
    })
  }
  function cgOff() {
    clearTimeout(cgT)
    if (cgMo) { cgMo.disconnect(); cgMo = null }
    if (cgIo) { cgIo.disconnect(); cgIo = null }
  }
  function applyCgrid() {
    const onNow = !!S().cgrid
    root.classList.toggle('ts-cgrid', onNow)
    cgOff()
    const blk = $('#rm_print_characters_block')
    if (onNow && blk) {
      if (W.IntersectionObserver) cgIo = new W.IntersectionObserver(es => es.forEach(x => { if (x.isIntersecting) { cgIo.unobserve(x.target); cgLoad(x.target) } }), { rootMargin: '400px 0px' })
      cgMo = new W.MutationObserver(() => { clearTimeout(cgT); cgT = setTimeout(cgridRun, 60) })
      cgMo.observe(blk, { childList: true, subtree: true })
    }
    cgridRun()
  }

  // ==================== 11. 同步删除世界书 ====================
  // ---------- 11.1 平时先记下每个角色的世界书：角色删掉后就读不到了 ----------
  const wiMap = new Map()   // 角色头像文件名 → 主世界书
  let wiPend = null, wiQ = [], wiT = 0, wiSnapT = 0
  const priOf = ch => String((ch && ch.data && ch.data.extensions && ch.data.extensions.world) || '').trim()
  function wiSnapAll() {
    const c = ctx(); if (!c || !Array.isArray(c.characters)) return
    for (const ch of c.characters) { if (!ch || !ch.avatar) continue; const w = priOf(ch); if (w) wiMap.set(ch.avatar, w); else wiMap.delete(ch.avatar) }
  }
  const wiSnapSoon = () => { clearTimeout(wiSnapT); wiSnapT = setTimeout(wiSnapAll, 600) }
  // 点酒馆角色编辑页的删除按钮时：再记下当前角色的附加世界书
  function wiSnapCur() {
    const c = ctx(); if (!c || c.groupId) return
    const ch = c.characters && c.characters[c.characterId]; if (!ch) return
    const books = new Set(); const p = priOf(ch); if (p) books.add(p)
    try { const r = W.__moliTH.getCharWorldbookNames('current'); if (r && r.primary) books.add(r.primary); ((r && r.additional) || []).forEach(n => n && books.add(n)) } catch (e) {}
    wiPend = { avatar: ch.avatar, books: [...books], t: Date.now() }
  }

  // ---------- 11.2 筛选和删除 ----------
  const wtt = (t, k) => toast(t, k, { timeOut: 8000 })
  // 一个角色绑定的世界书：主世界书和附加世界书
  function wiBooksOf(ch) {
    const books = new Set(); const p = priOf(ch); if (p) books.add(p)
    try { const r = W.__moliTH.getCharWorldbookNames(ch.name); ((r && r.additional) || []).forEach(n => n && books.add(n)) } catch (e) {}
    return [...books]
  }
  // 筛掉不能删的：别的角色还在用的、全局启用中的。avs 是要删的角色，返回 { cand 可以删的, skip [[名字, 原因]] }
  function wiFilter(avs, books) {
    const c = ctx(), TH = W.__moliTH, gone = new Set(avs)
    let global = []
    try { global = TH.getGlobalWorldbookNames() || [] } catch (e) { global = $$('#world_info option:checked').map(o => o.textContent.trim()) }
    const others = ((c && c.characters) || []).filter(x => x && !gone.has(x.avatar))
    const used = new Set(others.map(priOf).filter(Boolean))
    if (TH && typeof TH.getCharWorldbookNames === 'function') {
      for (const x of others) { try { const r = TH.getCharWorldbookNames(x.name); ((r && r.additional) || []).forEach(n => n && used.add(n)) } catch (e) {} }
    }
    const cand = [], skip = []
    for (const b of new Set(books)) {
      if (used.has(b)) skip.push([b, '别的角色还在用'])
      else if (global.includes(b)) skip.push([b, '全局启用中'])
      else cand.push(b)
    }
    return { cand, skip }
  }
  async function wiDel(name) {
    const TH = W.__moliTH
    try { if (TH && typeof TH.deleteWorldbook === 'function') { const r = await TH.deleteWorldbook(name); if (r !== false) return true } } catch (e) {}
    try { const r = await fetch('/api/worldinfo/delete', { method: 'POST', headers: hdrs(), body: JSON.stringify({ name }) }); return r.ok } catch (e) { return false }
  }
  // 逐个删除，删完刷新世界书列表并提示结果
  async function wiDelList(pick) {
    const done = [], fail = []
    for (const b of pick) { if (await wiDel(b)) done.push(b); else fail.push(b) }
    try { const c = ctx(); if (c && typeof c.updateWorldInfoList === 'function') await c.updateWorldInfoList() } catch (e) {}
    if (done.length) wtt('已删除世界书：' + done.join('、'), 'success')
    if (fail.length) wtt('以下世界书没能删除：' + fail.join('、'), 'error')
    later()
  }

  // ---------- 11.3 在酒馆自带的列表里删了角色：弹出世界书删除确认 ----------
  // 角色页自己删的角色（第 18 章）：世界书已经在它的确认弹窗里处理过，这里跳过
  const wiSkip = new Set()
  function wiOnDelete(d) {
    const ch = d && (d.character || (d.detail && d.detail.character))
    const av = ch && ch.avatar; if (!av) return
    if (wiSkip.has(av)) { wiSkip.delete(av); wiMap.delete(av); return }
    const books = new Set(); const p = priOf(ch) || wiMap.get(av); if (p) books.add(p)
    if (wiPend && wiPend.avatar === av && Date.now() - wiPend.t < 120000) wiPend.books.forEach(b => books.add(b))
    wiQ.push({ av, name: ch.name || '', books: [...books] })
    // 等一小会儿，看是不是一次删了好几个
    clearTimeout(wiT); wiT = setTimeout(wiRun, 900)
  }
  // 一次删了好几个时，为了安全不删世界书
  async function wiRun() {
    const q = wiQ.splice(0); wiPend = null
    if (!q.length) return
    if (q.length > 1) return wtt('一次删除了多个角色，为了安全，没有删除任何世界书', 'warning')
    const { av, name, books } = q[0]
    wiMap.delete(av)
    if (!books.length) return
    const { cand, skip } = wiFilter([av], books)
    if (!cand.length) { if (skip.length) wtt('绑定的世界书都没有删除：' + skip.map(x => x[0] + '（' + x[1] + '）').join('、'), 'info'); return }
    const r = await ask({ title: '同步删除世界书', info: `${name ? `「${name}」` : '这个角色'}已删除。要一起删除它绑定的世界书吗？关掉开关的会保留。删除后无法恢复。`,
      items: cand.map(n => ({ n })).concat(skip.map(([n, w]) => ({ n, why: w + '，不删除' }))), no: '保留' })
    if (!r || !r.pick.length) return wtt('已保留世界书', 'info')
    await wiDelList(r.pick)
  }
  function wiOff() { clearTimeout(wiT); clearTimeout(wiSnapT); wiQ = []; wiPend = null }

  // ==================== 12. 侧边栏美化的特效 ====================
  // ---------- 12.1 画图工具 ----------
  const FOLDER = 'ts-sidebar'
  const mkc = (w, h) => { const c = D.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c }
  const loadImg = src => new Promise(res => { if (!src) return res(null); const im = new W.Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src })
  const toUrl = cv => new Promise(res => { try { cv.toBlob(b => res(b ? W.URL.createObjectURL(b) : null), 'image/jpeg', .92) } catch (e) { res(null) } })
  const revoke = u => { if (u && /^blob:/.test(u)) try { W.URL.revokeObjectURL(u) } catch (e) {} }
  const reduce = () => { try { return W.matchMedia('(prefers-reduced-motion: reduce)').matches } catch (e) { return false } }
  let fxSrc = null, fxTok = 0, fxBakeT = 0, rain = null
  let FSUP = null
  // 浏览器的画布支不支持模糊滤镜：不支持时用缩小再放大的办法模糊
  function filterOK() {
    if (FSUP !== null) return FSUP
    try {
      const a = mkc(8, 1), x = a.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 8, 1); x.fillStyle = '#fff'; x.fillRect(4, 0, 4, 1)
      const b = mkc(8, 1), y = b.getContext('2d')
      if (!('filter' in y)) return (FSUP = false)
      y.filter = 'blur(2px)'; y.drawImage(a, 0, 0)
      FSUP = y.getImageData(3, 0, 1, 1).data[0] > 15
    } catch (e) { FSUP = false }
    return FSUP
  }
  // 把图片画成指定大小，同时加上模糊和亮度
  function blurImg(im, bw, bh, b, br) {
    const cv = mkc(bw, bh), c = cv.getContext('2d')
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'
    if (b <= .3) c.drawImage(im, 0, 0, cv.width, cv.height)
    else if (filterOK()) {
      const p = b * 2; c.filter = `blur(${b.toFixed(1)}px)`
      c.drawImage(im, -p, -p, cv.width + p * 2, cv.height + p * 2); c.filter = 'none'
    } else {
      const f = Math.max(1, b / 2), t = mkc(cv.width / f, cv.height / f), tc = t.getContext('2d')
      tc.imageSmoothingEnabled = true; tc.imageSmoothingQuality = 'high'
      tc.drawImage(im, 0, 0, t.width, t.height)
      c.drawImage(t, 0, 0, cv.width, cv.height)
    }
    if (br < .99) { c.fillStyle = `rgba(0,0,0,${(1 - br).toFixed(2)})`; c.fillRect(0, 0, cv.width, cv.height) }
    else if (br > 1.01) {
      const cp = mkc(cv.width, cv.height); cp.getContext('2d').drawImage(cv, 0, 0)
      c.globalCompositeOperation = 'lighter'; c.globalAlpha = Math.min(1, br - 1); c.drawImage(cp, 0, 0)
      c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1
    }
    return cv
  }
  function cover(iw, ih, w, h) { const k = Math.max(w / iw, h / ih), cw = iw * k, chh = ih * k; return { x: (w - cw) / 2, y: (h - chh) / 2, w: cw, h: chh } }
  function sideBox() {
    const r = side ? side.getBoundingClientRect() : null
    return { w: (r && r.width) || Math.min(W.innerWidth * .78, 360), h: (r && r.height) || W.innerHeight }
  }

  // ---------- 12.2 特效名单、风、水珠、模糊贴图 ----------
  // 当前特效：水汽 mist、落花 petal、飞雪 snow、光晕 halo，默认水汽
  const FX_NAMES = [['mist', '水汽'], ['petal', '落花'], ['snow', '飞雪'], ['halo', '光晕']]
  const fxMode = () => { const m = SF().fx; return FX_NAMES.some(x => x[0] === m) ? m : 'mist' }
  // 风：所有雪和花瓣顺着同一个角度落下（约 18°），偏左还是偏右在编辑侧边栏美化里设置，默认偏左
  const WIND = .32
  const windDir = () => SF().wind === 'r' ? 1 : -1
  // 新出现的雪和花瓣从上方进来；上风那一侧多留出一段，斜着落下后才能铺满画面
  const spawnX = (w, h) => { const ex = h * WIND; return windDir() < 0 ? R() * (w + ex) : R() * (w + ex) - ex }
  // 水珠：像小透镜，上暗下亮
  const SPC = {}
  function sprite(k) {
    k = k || 1
    if (SPC[k]) return SPC[k]
    const N = 64, s = mkc(N, N), g = s.getContext('2d'), c = N / 2, r = N / 2 - 2
    let lg = g.createLinearGradient(0, c - r, 0, c + r)
    lg.addColorStop(0, `rgba(0,0,0,${Math.min(.8, .46 * k).toFixed(3)})`)
    lg.addColorStop(.45, `rgba(0,0,0,${Math.min(.55, .26 * k).toFixed(3)})`)
    lg.addColorStop(.78, 'rgba(0,0,0,.05)')
    lg.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = lg; g.beginPath(); g.arc(c, c, r, 0, 7); g.fill()
    let rg = g.createRadialGradient(c, c + r * .45, 0, c, c + r * .45, r * .75)
    rg.addColorStop(0, 'rgba(255,255,255,.32)'); rg.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = rg; g.beginPath(); g.arc(c, c, r, 0, 7); g.fill()
    g.globalCompositeOperation = 'destination-in'
    const mg = g.createRadialGradient(c, c + r * .2, r * .8, c, c + r * .2, r * 1.2)
    mg.addColorStop(0, 'rgba(0,0,0,1)'); mg.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = mg; g.fillRect(0, 0, N, N)
    g.globalCompositeOperation = 'source-over'
    const cg = g.createLinearGradient(c - r, 0, c + r, 0)
    cg.addColorStop(0, 'rgba(255,255,255,0)'); cg.addColorStop(.5, `rgba(255,255,255,${Math.min(1, .8 + .1 * k).toFixed(2)})`); cg.addColorStop(1, 'rgba(255,255,255,0)')
    g.strokeStyle = cg; g.lineWidth = r * .15; g.lineCap = 'round'
    g.beginPath(); g.arc(c, c, r * .82, Math.PI * .14, Math.PI * .86); g.stroke()
    rg = g.createRadialGradient(c - r * .3, c - r * .36, 0, c - r * .3, c - r * .36, r * .22)
    rg.addColorStop(0, 'rgba(255,255,255,.65)'); rg.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = rg; g.fillRect(0, 0, N, N)
    return (SPC[k] = s)
  }
  const beadR = () => R() < .7 ? .7 + R() * .9 : 1.6 + R() * 1.8
  function bead(k, x, y, r) {
    if (r < .9) { k.fillStyle = `rgba(255,255,255,${.3 + R() * .3})`; k.fillRect(x, y, r * 1.5, r * 1.5) }
    else k.drawImage(sprite(), x - r, y - r, r * 2, r * 2.1)
  }
  // 把贴图加上模糊，四周留出边；s.k 是模糊后比原图大多少
  function blurred(src, b) {
    const p = Math.ceil(b * 2), s = mkc(src.width + p * 2, src.height + p * 2), g = s.getContext('2d')
    if (b <= 0) g.drawImage(src, p, p)
    else if (filterOK()) { g.filter = `blur(${b}px)`; g.drawImage(src, p, p); g.filter = 'none' }
    else {
      const f = Math.max(1, b / 1.5), t = mkc(src.width / f, src.height / f)
      t.getContext('2d').drawImage(src, 0, 0, t.width, t.height)
      g.imageSmoothingEnabled = true; g.drawImage(t, p, p, src.width, src.height)
    }
    s.k = s.width / src.width
    return s
  }

  // ---------- 12.3 樱花花瓣，以及弯曲的画法 ----------
  // 樱花花瓣：根部淡粉，往花瓣尖慢慢变得更浅；花瓣尖有个小缺口
  const PINK = [['#FFDDE6', '#FFEAF2'], ['#FFD6E1', '#FFF0F5'], ['#FCD5DF', '#FFE6EE'], ['#FFE1EA', '#FFF3F7']]
  function petalPath(g) {
    g.beginPath(); g.moveTo(0, 18)
    g.bezierCurveTo(-15, 8, -13, -13, -4, -18)
    g.lineTo(0, -13); g.lineTo(4, -18)
    g.bezierCurveTo(13, -13, 15, 8, 0, 18); g.closePath()
  }
  function petalBase(ci, N) {
    const s = mkc(N, N), g = s.getContext('2d'), [dk, lt] = PINK[ci], k = N / 48
    g.setTransform(k, 0, 0, k, N / 2, N / 2 + k)
    petalPath(g)
    const lg = g.createLinearGradient(0, 18, 0, -18)
    lg.addColorStop(0, dk); lg.addColorStop(.6, lt); lg.addColorStop(1, lt)
    g.fillStyle = lg; g.fill()
    // 细细的轮廓，在白雾上也看得清
    g.strokeStyle = 'rgba(235,175,192,.45)'; g.lineWidth = .7; g.stroke()
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = .6
    g.beginPath(); g.moveTo(0, 15); g.lineTo(0, -9); g.stroke()
    g.setTransform(1, 0, 0, 1, 0, 0)
    return s
  }
  // 花瓣的暗面：背光的一侧用它盖一层
  function darkOf(s) {
    if (s.dk) return s.dk
    const d = mkc(s.width, s.height), g = d.getContext('2d')
    g.drawImage(s, 0, 0); g.globalCompositeOperation = 'source-atop'
    g.fillStyle = 'rgb(214,150,168)'; g.fillRect(0, 0, d.width, d.height)
    return (s.dk = d)
  }
  // 弯曲的花瓣：把花瓣当成沿宽度方向弯起来的一片，th 是翻转角度，bend 是弯曲程度
  // 分成一列一列画，翻转时两边缩窄得不一样，转到侧面能看到一道弧线，背光的一侧暗一点
  const STRIPS = 16
  let PCV = null, PCX = null
  function drawCurved(g, s, x, y, sz, rot, th, bend, a) {
    const Q = 2, d = sz * (s.k || 1) * Q, half = d / 2, need = Math.ceil(d) + 8
    if (!PCV || PCV.width < need) { PCV = mkc(Math.max(need, 128), Math.max(need, 128)); PCX = PCV.getContext('2d') }
    const q = PCX, o = PCV.width / 2, sw = s.width / STRIPS, dk = darkOf(s)
    const Rc = half / Math.max(.05, bend), ct = Math.cos(th), st = Math.sin(th)
    const px = u => { const al = u / Rc; return Rc * Math.sin(al) * ct + Rc * (1 - Math.cos(al)) * st }
    q.globalAlpha = 1; q.clearRect(0, 0, PCV.width, PCV.height)
    for (let i = 0; i < STRIPS; i++) {
      const u0 = -half + d * i / STRIPS, u1 = u0 + d / STRIPS
      let x0 = px(u0), x1 = px(u1); if (x1 < x0) { const t = x0; x0 = x1; x1 = t }
      const sx = sw * i
      q.globalAlpha = 1; q.drawImage(s, sx, 0, sw, s.height, o + x0 - .4, o - half, x1 - x0 + .8, d)
      const shd = 1 - Math.abs(Math.cos((u0 + u1) / 2 / Rc - th))
      if (shd > .03) { q.globalAlpha = shd * .6; q.drawImage(dk, sx, 0, sw, dk.height, o + x0, o - half, x1 - x0, d) }
    }
    q.globalAlpha = 1
    g.save(); g.translate(x, y); g.rotate(rot); g.globalAlpha = a
    g.drawImage(PCV, -o / Q, -o / Q, PCV.width / Q, PCV.height / Q); g.restore()
  }
  // 三种对焦：0 清晰（中间），1 远处，2 近处
  const PB = [0, 2, 1.5], PSC = {}
  function petalSprite(ci, lv) {
    lv = lv || 0
    const key = ci + '_' + lv
    return PSC[key] || (PSC[key] = blurred(petalBase(ci, 48), PB[lv]))
  }
  // 粘在玻璃上的湿花瓣：边缘几处被水浸得半透明，表面有小水珠和一道反光
  function wetOf(s) {
    const N = s.width, g = s.getContext('2d'), k = N / 48, cx = N / 2, cy = N / 2 + k
    g.globalCompositeOperation = 'destination-out'
    for (let i = 0, n = 3 + ((R() * 3) | 0); i < n; i++) {
      const a = R() * 6.3, x = cx + Math.cos(a) * 11 * k, y = cy + Math.sin(a) * 17 * k, r = (5 + R() * 7) * k
      const rg = g.createRadialGradient(x, y, 0, x, y, r)
      rg.addColorStop(0, `rgba(0,0,0,${(.45 + R() * .3).toFixed(2)})`); rg.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2)
    }
    g.globalCompositeOperation = 'source-atop'
    const sp = sprite()
    for (let i = 0, n = 2 + ((R() * 4) | 0); i < n; i++) {
      const r = (1.2 + R() * 2.2) * k, x = cx + (R() - .5) * 16 * k, y = cy + (R() - .5) * 22 * k
      g.drawImage(sp, x - r, y - r, r * 2, r * 2.1)
    }
    const lg = g.createLinearGradient(N * .3, N * .2, N * .6, N * .55)
    lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(.5, 'rgba(255,255,255,.35)'); lg.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = lg; g.fillRect(0, 0, N, N)
    g.globalCompositeOperation = 'source-over'
    s.k = 1
    return s
  }
  const wetPetal = ci => wetOf(petalBase(ci, 96))
  // 飘落的花瓣：L = 0 远处（慢、会飘），1 中间（清晰），2 近处（快、几乎不晃）
  function mkPetal(L, w, h, sc, y) {
    const p = { L, x: spawnX(w, h), y: y == null ? -30 * sc : y, rot: R() * 6.3, vr: (R() - .5) * .03, ph: R() * 6.3, sp: R() * 6.3, ci: (R() * 4) | 0, bd: .45 + R() * .4 }
    if (L === 0) Object.assign(p, { sz: (14 + R() * 4) * sc, vy: .35 + R() * .15, vp: .03 + R() * .02, sw: .7, fq: .02 + R() * .01, a: .75 })
    else if (L === 1) Object.assign(p, { sz: (17 + R() * 6) * sc, vy: .8 + R() * .3, vp: .05 + R() * .03, sw: .35, fq: .03 + R() * .01, a: .95 })
    else Object.assign(p, { sz: (26 + R() * 8) * sc, vy: 1.5 + R() * .5, vp: .06 + R() * .03, sw: .12, fq: .04, a: .9 })
    return p
  }
  function drawFall(g, p, n) { drawCurved(g, petalSprite(p.ci, [1, 0, 2][p.L]), p.x, p.y, p.sz, p.rot, p.ph, p.bd, p.a * (n ? .78 : 1)) }
  // 粘住的花瓣：离眼睛最近，所以最大；贴着玻璃，弯得少一些
  function mkStuck(w, h, sc) {
    return { x: w * (.1 + R() * .8), y: h * (.08 + R() * .84), sz: (32 + R() * 10) * sc, rot: R() * 6.3, th: (R() - .5) * .9,
      bd: .25 + R() * .2, spr: wetPetal((R() * 4) | 0), a: 1, vy: 0 }
  }
  function drawStuck(g, p, n) { drawCurved(g, p.spr, p.x, p.y, p.sz, p.rot, p.th, p.bd, p.a * (n ? .82 : 1)) }

  // ---------- 12.4 雪 ----------
  // 雪：不规则的一小团，由几粒雪挤在一起；夜晚偏淡蓝灰。6 种形状，每种分清晰和近处模糊两份
  const snowCol = n => n ? '214,226,242' : '255,255,255'
  const SNOW_SHAPES = 6, FSC = {}
  function flakeSprite(n, i, near) {
    const key = (n ? 1 : 0) + '_' + i + '_' + (near ? 1 : 0)
    if (FSC[key]) return FSC[key]
    const N = 32, s0 = mkc(N, N), g = s0.getContext('2d'), c = N / 2, col = snowCol(n)
    for (let j = 0, parts = 3 + (i % 3); j < parts; j++) {
      const a = R() * 6.3, d = R() * 5, x = c + Math.cos(a) * d, y = c + Math.sin(a) * d * .8, r = 4 + R() * 4
      const rg = g.createRadialGradient(x, y, 0, x, y, r)
      rg.addColorStop(0, `rgba(${col},.95)`); rg.addColorStop(.65, `rgba(${col},.8)`); rg.addColorStop(1, `rgba(${col},0)`)
      g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill()
    }
    const s = near ? blurred(s0, 2.5) : s0
    if (!near) s.k = 1
    return (FSC[key] = s)
  }
  // L = 0 远处（慢、会飘），1 中间（清晰），2 近处（快、几乎不晃、虚一点）
  function mkFlake(L, w, h, sc, y) {
    const f = { L, x: spawnX(w, h), y: y == null ? -24 * sc : y, sp: R() * 6.3, sh: (R() * SNOW_SHAPES) | 0, rot: R() * 6.3 }
    if (L === 0) Object.assign(f, { r: (1.6 + R() * 1) * sc, vy: .25 + R() * .15, a: .45 + R() * .2, sw: .5, fq: .02 + R() * .01 })
    else if (L === 1) Object.assign(f, { r: (2.2 + R() * 1.2) * sc, vy: .7 + R() * .4, a: .85 + R() * .15, sw: .25, fq: .03 + R() * .01 })
    else Object.assign(f, { r: (4.5 + R() * 2.5) * sc, vy: 1.7 + R() * .7, a: .6 + R() * .2, sw: .08, fq: .04 })
    return f
  }
  // 顺着运动方向拉长、两边变窄：落得越快拉得越长；同时慢慢翻转
  function drawFlake(g, f, n) {
    const vx = Math.sin(f.sp) * f.sw + f.vy * WIND * windDir(), v = Math.hypot(vx, f.vy)
    const st = 1 + Math.min(1.1, v * .55), s = flakeSprite(n, f.sh, f.L === 2), d = f.r * 2.4 * (s.k || 1)
    g.save(); g.translate(f.x, f.y); g.rotate(Math.atan2(-vx, f.vy)); g.scale(1 / Math.sqrt(st), st)
    g.rotate(f.rot + f.sp * .6); g.globalAlpha = f.a * (n ? .8 : 1)
    g.drawImage(s, -d / 2, -d / 2, d, d); g.restore()
  }
  // 静止画面：雪和花瓣按远中近各撒几片，落花再粘几片（编辑侧边栏美化的模拟图用）
  function scatter(g, w, h, sc, n, md) {
    const put = (lims, mkf, df) => lims.forEach((cnt, L) => { for (let i = 0; i < cnt; i++) { const o = mkf(L, w, h, sc, R() * h); o.x = R() * w; df(g, o, n) } })
    if (md === 'snow') put([16, 8, 3], mkFlake, drawFlake)
    if (md === 'petal') {
      put([4, 3, 1], mkPetal, drawFall)
      for (let i = 0, t = 3 + ((R() * 3) | 0); i < t; i++) drawStuck(g, mkStuck(w, h, sc), n)
    }
  }

  // ---------- 12.5 冰霜 ----------
  // 贴着四边结一圈，越靠边越厚，中间透；白天偏白，夜晚偏淡蓝灰
  const edgePt = (w, h, d) => {
    const p = R() * 2 * (w + h)
    if (p < w) return { x: p, y: d, a: Math.PI / 2 }
    if (p < 2 * w) return { x: p - w, y: h - d, a: -Math.PI / 2 }
    if (p < 2 * w + h) return { x: d, y: p - 2 * w, a: 0 }
    return { x: w - d, y: p - 2 * w - h, a: Math.PI }
  }
  function frost(w, h, n, sc) {
    const cv = mkc(w, h), g = cv.getContext('2d'), T = Math.min(w, h) * .2
    const col = n ? '190,208,232' : '255,255,255', A = n ? .7 : 1
    const band = (x0, y0, x1, y1, rx, ry, rw, rh) => {
      const lg = g.createLinearGradient(x0, y0, x1, y1)
      lg.addColorStop(0, `rgba(${col},${(.55 * A).toFixed(2)})`); lg.addColorStop(.35, `rgba(${col},${(.2 * A).toFixed(2)})`); lg.addColorStop(1, `rgba(${col},0)`)
      g.fillStyle = lg; g.fillRect(rx, ry, rw, rh)
    }
    band(0, 0, 0, T, 0, 0, w, T); band(0, h, 0, h - T, 0, h - T, w, T)
    band(0, 0, T, 0, 0, 0, T, h); band(w, 0, w - T, 0, w - T, 0, T, h)
    // 霜粒
    const N = Math.round((w + h) * 5)
    for (let i = 0; i < N; i++) {
      const t = R() * R(), q = edgePt(w, h, t * T), r = (.5 + R() * 1.8) * sc
      g.fillStyle = `rgba(${col},${((1 - t) * .55 * A).toFixed(3)})`
      g.beginPath(); g.arc(q.x, q.y, r, 0, 7); g.fill()
    }
    // 冰花纹路：从边缘往里长，两侧有小分叉
    g.lineCap = 'round'
    const M = Math.round((w + h) / 10)
    for (let i = 0; i < M; i++) {
      const q = edgePt(w, h, R() * T * .15), a = q.a + (R() - .5) * 1.4, L = T * (.25 + R() * .6)
      g.strokeStyle = `rgba(${col},${((.25 + R() * .25) * A).toFixed(2)})`; g.lineWidth = (.5 + R() * .6) * sc
      const ex = q.x + Math.cos(a) * L, ey = q.y + Math.sin(a) * L
      g.beginPath(); g.moveTo(q.x, q.y); g.lineTo(ex, ey)
      for (let j = 1; j < 4; j++) {
        const f = j / 4, bx = q.x + (ex - q.x) * f, by = q.y + (ey - q.y) * f, bl = L * .3 * (1 - f)
        for (const sd of [1, -1]) { g.moveTo(bx, by); g.lineTo(bx + Math.cos(a + sd * .7) * bl, by + Math.sin(a + sd * .7) * bl) }
      }
      g.stroke()
    }
    return cv
  }
  // 霜的面积：G 从 0.35（只剩四个角）到 1（四边都结满）；擦掉中间的部分
  function frostMask(g, w, h, G) {
    const a = Math.max(0, .95 - .5 * G), b = a + .25
    g.save(); g.translate(w / 2, h / 2); g.scale(w / 2, h / 2)
    const rg = g.createRadialGradient(0, 0, 0, 0, 0, b)
    rg.addColorStop(0, 'rgba(0,0,0,1)'); rg.addColorStop(a / b, 'rgba(0,0,0,1)'); rg.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = rg; g.fillRect(-1, -1, 2, 2); g.restore()
  }
  // 固定厚度的冰霜（静止画面用）
  function frostAt(w, h, n, sc, G) {
    const cv = frost(w, h, n, sc), g = cv.getContext('2d')
    g.globalCompositeOperation = 'destination-out'; frostMask(g, w, h, G); g.globalCompositeOperation = 'source-over'
    return cv
  }
  // 飞雪模式下，擦痕边缘留一点碎冰
  function iceBits(g, list, L, sc, n) {
    const col = n ? '205,220,240' : '255,255,255'
    for (const s of list) {
      if (s.e) continue
      const p = s.p || [], hw = s.w * L.w / 2
      for (let i = 2; i < p.length; i += 2) {
        const x0 = L.x + p[i - 2] * L.w, y0 = L.y + p[i - 1] * L.h
        const dx = L.x + p[i] * L.w - x0, dy = L.y + p[i + 1] * L.h - y0, len = Math.hypot(dx, dy)
        if (len < .5) continue
        const nx = -dy / len, ny = dx / len, cnt = Math.max(1, Math.round(len / (1.6 * sc)))
        for (let j = 0; j < cnt; j++) {
          const t = (j + R()) / cnt, px = x0 + dx * t, py = y0 + dy * t
          for (const sd of [1, -1]) {
            if (R() > .6) continue
            const off = hw + R() * 2.5 * sc, r = (.4 + R() * 1.1) * sc
            g.fillStyle = `rgba(${col},${(.35 + R() * .45).toFixed(2)})`
            g.fillRect(px + nx * off * sd - r / 2, py + ny * off * sd - r / 2, r, r)
          }
        }
      }
    }
  }

  // ---------- 12.6 光晕：色温、夜晚的光斑、白天的光圈和光束 ----------
  // 色温换成颜色：白天的光束和光圈用（3500～4000K）
  function kRGB(K) {
    const t = K / 100
    let r, g, b
    if (t <= 66) { r = 255; g = 99.4708025861 * Math.log(t) - 161.1195681661 }
    else { r = 329.698727446 * Math.pow(t - 60, -.1332047592); g = 288.1221695283 * Math.pow(t - 60, -.0755148492) }
    b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307
    return [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, v)))).join(',')
  }
  // 两个颜色按比例混合（'r,g,b' 格式）
  const mixc = (a, b, t) => { const x = a.split(',').map(Number), y = b.split(',').map(Number); return x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',') }
  // 夜晚光斑的颜色和比例：前五种是大多数，后两种很少
  const NIGHT_COL = [['#FFE0B2', 18], ['#FFCC80', 19], ['#FFAB40', 19], ['#FF8F00', 18], ['#FF6F00', 18], ['#C6E6E8', 5], ['#E65100', 3]]
  const nightCol = () => { let q = R() * 100; for (const [c, n] of NIGHT_COL) { if ((q -= n) < 0) return c } return NIGHT_COL[0][0] }
  // 夜晚的光斑：中心偏白的亮芯，边缘一圈稍亮，外面一圈比光斑大得多的柔光
  // BK_DISC 是光斑本体占贴图的比例，越小外面的柔光越大；BK_GLOW 是柔光的浓度
  const BK_DISC = .24, BK_GLOW = .60, BKC = {}
  function bokehSprite(hex) {
    if (BKC[hex]) return BKC[hex]
    const N = 160, c = N / 2, r = N * BK_DISC, col = rgbs(hex), s = mkc(N, N), g = s.getContext('2d')
    let rg = g.createRadialGradient(c, c, r * .5, c, c, c)
    rg.addColorStop(0, `rgba(${col},${BK_GLOW})`); rg.addColorStop(.3, `rgba(${col},${(BK_GLOW * .4).toFixed(2)})`)
    rg.addColorStop(.65, `rgba(${col},${(BK_GLOW * .1).toFixed(2)})`); rg.addColorStop(1, `rgba(${col},0)`)
    g.fillStyle = rg; g.fillRect(0, 0, N, N)
    const d0 = mkc(N, N), dg = d0.getContext('2d')
    rg = dg.createRadialGradient(c, c, 0, c, c, r)
    rg.addColorStop(0, `rgba(${mixc(col, '255,255,255', .5)},.95)`); rg.addColorStop(.55, `rgba(${mixc(col, '255,255,255', .2)},.85)`)
    rg.addColorStop(.88, `rgba(${col},.95)`); rg.addColorStop(1, `rgba(${col},.55)`)
    dg.fillStyle = rg; dg.beginPath(); dg.arc(c, c, r, 0, 7); dg.fill()
    const bd = blurred(d0, 2.5), p = (bd.width - N) / 2
    g.drawImage(bd, -p, -p)
    s.k = N / (2 * r)
    return (BKC[hex] = s)
  }
  // 白天的光圈：kind 0 彩虹边的圆圈，1 实心的柔光斑，2 六边形光斑，3 七边形光斑
  const RAINBOW = [[.8, '170,130,255'], [.84, '120,170,255'], [.88, '120,235,190'], [.92, '255,240,150'], [.95, '255,180,110'], [.98, '255,125,125']]
  const RGC = {}
  function ringSprite(K, kind) {
    const key = Math.round(K / 100) + '_' + kind; if (RGC[key]) return RGC[key]
    const N = 128, s0 = mkc(N, N), g = s0.getContext('2d'), c = N / 2, r = c - 4, col = kRGB(K)
    if (kind >= 2) {
      const sides = kind === 2 ? 6 : 7
      g.beginPath()
      for (let i = 0; i < sides; i++) { const a = i * Math.PI * 2 / sides + Math.PI / 6; g[i ? 'lineTo' : 'moveTo'](c + Math.cos(a) * r, c + Math.sin(a) * r) }
      g.closePath()
      const rg = g.createRadialGradient(c, c, 0, c, c, r)
      rg.addColorStop(0, `rgba(${col},.22)`); rg.addColorStop(.8, `rgba(${col},.34)`); rg.addColorStop(1, `rgba(${mixc('255,190,150', col, .4)},.55)`)
      g.fillStyle = rg; g.fill()
      g.strokeStyle = `rgba(${mixc('255,210,170', col, .5)},.5)`; g.lineWidth = 2; g.stroke()
    } else {
      const rg = g.createRadialGradient(c, c, 0, c, c, r)
      if (kind === 0) { rg.addColorStop(0, `rgba(${col},.05)`); rg.addColorStop(.74, `rgba(${col},.12)`) }
      else { rg.addColorStop(0, `rgba(${col},.45)`); rg.addColorStop(.6, `rgba(${col},.26)`); rg.addColorStop(.76, `rgba(${col},.14)`) }
      for (const [p, cc] of RAINBOW) rg.addColorStop(p, `rgba(${mixc(cc, col, .4)},${kind === 0 ? .62 : .34})`)
      rg.addColorStop(1, `rgba(${col},0)`)
      g.fillStyle = rg; g.fillRect(0, 0, N, N)
    }
    return (RGC[key] = blurred(s0, 1.5))
  }
  // 白天的光束：一道从窄到宽的楔形光，越往外越淡；边缘模糊
  const BMC = {}
  function beamSprite(K) {
    const key = Math.round(K / 100); if (BMC[key]) return BMC[key]
    const L = 320, H = 120, s0 = mkc(L, H), g = s0.getContext('2d'), col = kRGB(key * 100)
    const lg = g.createLinearGradient(0, 0, L, 0)
    lg.addColorStop(0, `rgba(${col},.9)`); lg.addColorStop(.35, `rgba(${col},.45)`); lg.addColorStop(.75, `rgba(${col},.12)`); lg.addColorStop(1, `rgba(${col},0)`)
    g.fillStyle = lg; g.beginPath(); g.moveTo(0, H / 2 - 2); g.lineTo(L, 6); g.lineTo(L, H - 6); g.lineTo(0, H / 2 + 2); g.closePath(); g.fill()
    const s = blurred(s0, 6); s.pad = (s.width - L) / 2; s.mid = H / 2
    return (BMC[key] = s)
  }

  // ---------- 12.7 擦痕：存成相对图片的坐标 [{ w 笔刷宽 / 图片宽, p [x0,y0,x1,y1,...], e 1 表示橡皮擦 }] ----------
  // 按顺序画：擦玻璃挖开雾，橡皮擦把雾补回来
  function strokePaths(g, list, L, soft) {
    g.save(); g.fillStyle = g.strokeStyle = '#000'; g.lineCap = 'round'; g.lineJoin = 'round'
    if (soft && filterOK()) g.filter = `blur(${Math.max(.5, L.w / 500).toFixed(2)}px)`
    for (const s of list) {
      g.globalCompositeOperation = s.e ? 'destination-out' : 'source-over'
      const p = s.p || []; if (p.length < 2) continue
      const lw = Math.max(1, s.w * L.w), X = i => L.x + p[i] * L.w, Y = i => L.y + p[i + 1] * L.h
      if (p.length === 2) { g.beginPath(); g.arc(X(0), Y(0), lw / 2, 0, 7); g.fill(); continue }
      g.lineWidth = lw; g.beginPath(); g.moveTo(X(0), Y(0))
      for (let i = 2; i < p.length; i += 2) g.lineTo(X(i), Y(i))
      g.stroke()
    }
    g.restore()
  }
  // 擦痕边缘挂细小水珠
  function edgeBeads(g, list, L, sc) {
    const sp = sprite()
    for (const s of list) {
      const p = s.p || [], hw = s.w * L.w / 2
      for (let i = 2; i < p.length; i += 2) {
        const x0 = L.x + p[i - 2] * L.w, y0 = L.y + p[i - 1] * L.h
        const dx = L.x + p[i] * L.w - x0, dy = L.y + p[i + 1] * L.h - y0, len = Math.hypot(dx, dy)
        if (len < .5) continue
        const nx = -dy / len, ny = dx / len, n = Math.max(1, Math.round(len / (2.2 * sc)))
        for (let j = 0; j < n; j++) {
          const t = (j + R()) / n, px = x0 + dx * t, py = y0 + dy * t
          for (const sd of [1, -1]) {
            if (R() > .5) continue
            const r = (.5 + R() * 1.3) * sc, off = hw + r * .5 + R() * 1.5 * sc
            g.drawImage(sp, px + nx * off * sd - r, py + ny * off * sd - r, r * 2, r * 2.1)
          }
        }
      }
    }
  }

  // ---------- 12.8 蓝闪蝶的贴图、取色、星光 ----------
  // 默认自己画，也可以在编辑侧边栏美化里导入图片。翅膀展开时 120px
  const BF_SPAN = 120
  // 翅膀残影：飞的时候在当前位置叠几层刚才扇过的翅膀。GH 层数，GH_STEP 每层隔多远，GH_A 最浓的一层有多浓
  const GH = 6, GH_STEP = .32, GH_A = .54
  let BFC = null
  // 默认的蓝闪蝶：深蓝到亮蓝的金属光泽，翅膀外缘一圈黑边和小白点（按 3 倍画）
  function bfDefault() {
    const cv = mkc(240, 192), g = cv.getContext('2d')
    const fw = new W.Path2D('M1 -3C8 -16 24 -25 36.5 -21C37.5 -13 34 -5 29 1C20 3 9 2.5 1.5 1Z')
    const hw = new W.Path2D('M1.5 2C12 0 24 2 29 6C30.5 15 22 25 12 27.5C6 27.5 3 20 1 9Z')
    const veins = [[34, -19], [33, -11], [30, -3], [27, 6], [24, 16], [17, 24], [9, 26]]
    for (const sx of [1, -1]) {
      g.setTransform(3 * sx, 0, 0, 3, 120, 96)
      for (const [p, cx, cy, R0] of [[hw, 4, 6, 30], [fw, 4, -4, 36]]) {
        const rg = g.createRadialGradient(cx, cy, 0, cx, cy, R0)
        rg.addColorStop(0, '#0A2A78'); rg.addColorStop(.25, '#1559D8'); rg.addColorStop(.55, '#2F9BFF')
        rg.addColorStop(.78, '#5CC8FF'); rg.addColorStop(.92, '#1D55C8'); rg.addColorStop(1, '#071433')
        g.fillStyle = rg; g.fill(p)
        g.save(); g.clip(p)
        g.strokeStyle = '#060B18'; g.lineWidth = 4.5; g.stroke(p)
        g.strokeStyle = 'rgba(5,15,45,.35)'; g.lineWidth = .5; g.beginPath()
        for (const [x, y] of veins) { g.moveTo(1, 0); g.lineTo(x, y) }
        g.stroke()
        const lg = g.createLinearGradient(0, -20, 30, 20)
        lg.addColorStop(.3, 'rgba(255,255,255,0)'); lg.addColorStop(.5, 'rgba(200,240,255,.28)'); lg.addColorStop(.7, 'rgba(255,255,255,0)')
        g.fillStyle = lg; g.fillRect(-5, -30, 50, 60)
        g.restore()
      }
      g.fillStyle = 'rgba(255,255,255,.85)'
      for (const [x, y, r] of [[33.5, -18, .9], [34.5, -13, .8], [33, -8, .7], [30.5, -3.5, .6], [27, 9, .7], [24.5, 17, .7], [19, 23, .6]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill() }
    }
    // 身体、头和触角
    g.setTransform(3, 0, 0, 3, 120, 96)
    g.fillStyle = '#0C0F1A'
    g.beginPath(); g.ellipse(0, 6, 1.7, 10, 0, 0, 7); g.fill()
    g.beginPath(); g.arc(0, -5.5, 2, 0, 7); g.fill()
    g.strokeStyle = '#0C0F1A'; g.lineWidth = .6; g.lineCap = 'round'
    g.beginPath(); g.moveTo(-.6, -7); g.quadraticCurveTo(-2.5, -14, -6, -19); g.moveTo(.6, -7); g.quadraticCurveTo(2.5, -14, 6, -19); g.stroke()
    g.beginPath(); g.arc(-6, -19, .8, 0, 7); g.fill()
    g.beginPath(); g.arc(6, -19, .8, 0, 7); g.fill()
    g.setTransform(1, 0, 0, 1, 0, 0)
    return [cv, 225]
  }
  // 导入的图片：按图片宽度当作翼展，缩放到宽 240，四周留一点边
  function bfFromImg(im) {
    const k = Math.min(BF_SPAN * 2 / im.naturalWidth, BF_SPAN * 2.7 / im.naturalHeight), dw = im.naturalWidth * k, dh = im.naturalHeight * k
    const cv = mkc(dw + 10, dh + 10), g = cv.getContext('2d')
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'
    g.drawImage(im, 5, 5, dw, dh)
    return [cv, dw]
  }
  // 星光的颜色：先降低饱和度，再往白色调亮
  const pastel = (r, g, b) => {
    const y = .299 * r + .587 * g + .114 * b
    return [r, g, b].map(c => { c += (y - c) * .4; return Math.round(c + (255 - c) * .55) }).join(',')
  }
  // 翅膀残影用的贴图：轻微模糊，再把中间的身体挖掉
  function wingGhost(cv, span) {
    const mb = blurred(cv, 3), g = mb.getContext('2d'), bw = span * .07, cx = mb.width / 2
    const lg = g.createLinearGradient(cx - bw, 0, cx + bw, 0)
    lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(.35, 'rgba(0,0,0,1)'); lg.addColorStop(.65, 'rgba(0,0,0,1)'); lg.addColorStop(1, 'rgba(0,0,0,0)')
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = lg; g.fillRect(cx - bw, 0, bw * 2, mb.height)
    g.globalCompositeOperation = 'source-over'
    return mb
  }
  // 做好几份：清楚的、翅膀合起时盖上去的暗色、隔着毛玻璃时的模糊影子、翅膀残影
  // 再记下哪些地方有颜色：碎成星光时从这些点散开，每颗星光用离它最近的那种颜色
  function bfMake([cv, span]) {
    const dark = mkc(cv.width, cv.height), dg = dark.getContext('2d')
    dg.drawImage(cv, 0, 0); dg.globalCompositeOperation = 'source-atop'; dg.fillStyle = 'rgb(4,10,32)'; dg.fillRect(0, 0, cv.width, cv.height)
    const raw = [], bins = new Map()
    try {
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data
      for (let y = 0; y < cv.height; y += 3) for (let x = 0; x < cv.width; x += 3) {
        const i = (y * cv.width + x) * 4; if (d[i + 3] < 110) continue
        const r = d[i], g = d[i + 1], b = d[i + 2]
        let key = -1
        if (Math.max(r, g, b) > 70) {
          key = (r >> 5) << 6 | (g >> 5) << 3 | (b >> 5)
          const o = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 }
          o.n++; o.r += r; o.g += g; o.b += b; bins.set(key, o)
        }
        raw.push([x - cv.width / 2, y - cv.height / 2, key])
      }
    } catch (e) {}
    const top = [...bins.values()].sort((a, b) => b.n - a.n).slice(0, 5).map(o => [o.r / o.n, o.g / o.n, o.b / o.n])
    const pal = top.length ? top.map(c => pastel(...c)) : ['205,225,255']
    const near = new Map()
    const pick = key => {
      if (key < 0 || !top.length) return (R() * pal.length) | 0
      if (near.has(key)) return near.get(key)
      const o = bins.get(key), c = [o.r / o.n, o.g / o.n, o.b / o.n]
      let bi = 0, bd = 1e9
      top.forEach((t, i) => { const dd = (t[0] - c[0]) ** 2 + (t[1] - c[1]) ** 2 + (t[2] - c[2]) ** 2; if (dd < bd) { bd = dd; bi = i } })
      near.set(key, bi); return bi
    }
    const pts = raw.map(([x, y, key]) => [x, y, pick(key)])
    if (!pts.length) for (let i = 0; i < 400; i++) { const a = R() * 6.3, r = Math.sqrt(R()); pts.push([Math.cos(a) * r * span / 2, Math.sin(a) * r * span / 3, 0]) }
    return { cv, span, dark, soft: blurred(cv, 12), mb: wingGhost(cv, span), pts, spk: pal.map(col => [0, 1, 2, 3].map(sh => flareSprite(col, sh))) }
  }
  // 取蝴蝶贴图：导入的图片还在读取时先返回空，读好后下一只就用它
  function bfGet() {
    const key = SF().bfly || ''
    if (BFC && BFC.key === key) return BFC.v
    const my = BFC = { key, v: null }
    if (!key) { my.v = bfMake(bfDefault()); return my.v }
    loadImg(key).then(im => { if (BFC === my) my.v = bfMake(im && im.naturalWidth ? bfFromImg(im) : bfDefault()) })
    return null
  }
  // 星光贴图：中心白色，外圈是 col 的浅色。sh：0 柔光点，1 十字星芒，2 放射状星芒，3 四角星
  const SPKC = {}
  function flareSprite(col, sh) {
    const key = col + '_' + sh; if (SPKC[key]) return SPKC[key]
    const N = 64, s = mkc(N, N), g = s.getContext('2d'), c = N / 2
    const glow = (r, a) => {
      const rg = g.createRadialGradient(c, c, 0, c, c, r)
      rg.addColorStop(0, `rgba(255,255,255,${a})`); rg.addColorStop(.35, `rgba(${col},${(a * .6).toFixed(2)})`); rg.addColorStop(1, `rgba(${col},0)`)
      g.fillStyle = rg; g.fillRect(0, 0, N, N)
    }
    const ray = (a, L, wd) => {
      const ca = Math.cos(a), sa = Math.sin(a), ex = c + ca * L, ey = c + sa * L, px = -sa * wd, py = ca * wd
      const lg = g.createLinearGradient(c, c, ex, ey)
      lg.addColorStop(0, 'rgba(255,255,255,.95)'); lg.addColorStop(.3, `rgba(${col},.7)`); lg.addColorStop(1, `rgba(${col},0)`)
      g.fillStyle = lg; g.beginPath(); g.moveTo(c + px, c + py); g.lineTo(ex, ey); g.lineTo(c - px, c - py); g.closePath(); g.fill()
    }
    if (sh === 0) glow(c, 1)
    else if (sh === 1) {
      glow(c * .45, 1)
      ray(-Math.PI / 2, c - 1, 1.5); ray(Math.PI / 2, c - 1, 1.5); ray(0, c * .78, 1.3); ray(Math.PI, c * .78, 1.3)
      for (let i = 0; i < 4; i++) ray(i * Math.PI / 2 + Math.PI / 4, c * .42, .9)
    } else if (sh === 2) {
      glow(c * .4, 1)
      for (let i = 0; i < 12; i++) {
        const f = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1
        ray(i / 12 * 6.283 + (f - .5) * .2, c * (.35 + f * .6), .5 + f * .5)
      }
    } else {
      glow(c * .35, .9)
      const V = c * .8, H = V * .7, q = V * .1
      g.fillStyle = `rgba(${col},.95)`; g.beginPath()
      g.moveTo(c, c - V); g.lineTo(c + q, c - q); g.lineTo(c + H, c); g.lineTo(c + q, c + q)
      g.lineTo(c, c + V); g.lineTo(c - q, c + q); g.lineTo(c - H, c); g.lineTo(c - q, c - q); g.closePath(); g.fill()
    }
    const rg = g.createRadialGradient(c, c, 0, c, c, c * .14)
    rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = rg; g.fillRect(0, 0, N, N)
    return (SPKC[key] = s)
  }

  // ---------- 12.9 动态特效（每秒 24 帧）：水珠、雨滴、冰霜、哈气、雪、花瓣、蝴蝶、光晕、手指擦玻璃 ----------
  function Rain(host) {
    const cv = D.createElement('canvas'); cv.className = 'rn'
    host.insertBefore(cv, $('.sh', host))
    const c = cv.getContext('2d'), dsp = sprite(1.5), mode = fxMode()
    // 水珠和雨滴：水汽、落花一直有；光晕只在夜晚有；飞雪没有
    const wetAlloc = mode === 'mist' || mode === 'petal' || mode === 'halo'
    const wetNow = () => mode === 'mist' || mode === 'petal' || (mode === 'halo' && nightNow())
    let wet = wetNow()
    const pet = mode === 'petal'
    // 触碰：先满屏起雾，保存的擦痕暂时不显示；手指擦过的地方 4 秒内清楚，之后用 6 秒慢慢起雾
    const hand = handOn(), HOLD = 4000, BACK = 6000
    let w = 0, h = 0, dpr = 1, raf = 0, last = 0, drops = [], mk = null, m = null, bk = null, k = null, pm = null, dens = 0, cap = 0
    let fr = null, frN = null, ft = null, ftc = null, bm = null, bmc = null, bs = null, bx = null, wL = null, wl = [], flakes = [], fall = [], stuck = []
    // gl 先画好整块玻璃（触碰和蝴蝶都要用），tm 是手指擦过的地方，tw 是每一笔
    let gl = null, gx = null, tm = null, tmx = null, tw = [], hraf = 0, hlast = 0
    // 蓝闪蝶：bf 是正在飞的那只，nextBf 是离下一只飞来还有多少毫秒
    let bf = null, nextBf = 0
    // 冰霜厚度 G：0.35 最薄，1 最厚；breath 是正在扩散的哈气
    let G = .7, breath = null, nextBreath = 0
    // 远、中、近三层各最多几片，以及补充的快慢：S 是雪，P 是花瓣
    const LIM_S = [30, 20, 10], RATE_S = [.03, .04, .03], LIM_P = [6, 6, 3], RATE_P = [.006, .008, .007]
    const fa = () => nightNow() ? .18 : .3
    const now = () => W.performance.now()
    const fogAt = (x, y) => { try { return m.getImageData(x | 0, y | 0, 1, 1).data[3] } catch (e) { return 255 } }
    const cut = g => { if (!pm) return; g.globalCompositeOperation = 'destination-out'; g.drawImage(pm, 0, 0, w, h); g.globalCompositeOperation = 'source-over' }
    function wipe(x0, y0, x1, y1, lw) {
      for (const [g, a, wd] of [[m, .95, lw], [k, 1, lw * 1.05]]) {
        g.globalCompositeOperation = 'destination-out'; g.strokeStyle = `rgba(0,0,0,${a})`; g.lineWidth = wd; g.lineCap = 'round'
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.globalCompositeOperation = 'source-over'
      }
      dens = Math.max(0, dens - Math.hypot(x1 - x0, y1 - y0) * lw * cap / (w * h))
    }
    // 冰霜：擦过的地方一起擦掉，边缘留碎冰；日夜颜色不同，切换日夜时重画
    function mkFrost() {
      frN = nightNow()
      fr = frost(Math.ceil(w), Math.ceil(h), frN, 1)
      if (pm) { const g = fr.getContext('2d'); cut(g); iceBits(g, wl, wL, 1, frN) }
    }
    function spread(lims, mkf) {
      const out = []
      lims.forEach((n, L) => { for (let i = 0; i < n; i++) { const o = mkf(L, w, h, 1, R() * h); o.x = R() * w; out.push(o) } })
      return out
    }
    // 粘在玻璃上的花瓣：每次打开侧边栏随机 3～5 片
    function seedStuck() {
      stuck = []
      if (!pet || !w) return
      for (let i = 0, n = 3 + ((R() * 3) | 0); i < n; i++) stuck.push(mkStuck(w, h, 1))
    }
    // 互动位置：在编辑侧边栏美化里设置的点附近随机偏一点；没设置时在画面中间偏下
    function breathAt(j) {
      j = j == null ? .12 : j
      const b = SF().breath || { x: .5, y: .62 }
      const x = Math.min(1, Math.max(0, +b.x + (R() - .5) * j)), y = Math.min(1, Math.max(0, +b.y + (R() - .5) * j))
      if (fxSrc) { const L = cover(fxSrc.iw, fxSrc.ih, w, h); return { x: L.x + x * L.w, y: L.y + y * L.h } }
      return { x: x * w, y: y * h }
    }
    // 一团哈气：几团雾叠在一起，形状不规则；每团往上飘的快慢不同
    function newBreath() {
      const p = breathAt(), Rr = Math.min(w, h) * (.3 + R() * .1), blobs = []
      for (let i = 0; i < 6; i++) { const a = R() * 6.3, d = R() * Rr * .4; blobs.push({ dx: Math.cos(a) * d, dy: Math.sin(a) * d * .8, r: Rr * (.45 + R() * .3), up: .6 + R() * .8 }) }
      return Object.assign(p, { t: 0, s: 0, rise: Rr * .7, blobs })
    }
    function paintBreath() {
      const b = breath, t = b.t, s = t < .2 ? t / .2 : 1 - (t - .2) / .8
      b.s = s * s * (3 - 2 * s)
      const gr = .45 + .55 * Math.min(1, t * 2.2), up = b.rise * (1 - (1 - t) * (1 - t))
      bmc.globalCompositeOperation = 'source-over'; bmc.clearRect(0, 0, w, h)
      for (const o of b.blobs) {
        const x = b.x + o.dx * gr, y = b.y + o.dy * gr - up * o.up, r = o.r * gr
        const rg = bmc.createRadialGradient(x, y, 0, x, y, r)
        rg.addColorStop(0, 'rgba(0,0,0,1)'); rg.addColorStop(.5, 'rgba(0,0,0,.7)'); rg.addColorStop(1, 'rgba(0,0,0,0)')
        bmc.fillStyle = rg; bmc.fillRect(x - r, y - r, r * 2, r * 2)
      }
    }
    function layBreath(g, fill, a) {
      bx.globalCompositeOperation = 'source-over'; bx.globalAlpha = 1; bx.clearRect(0, 0, w, h)
      fill(bx)
      bx.globalCompositeOperation = 'destination-in'; bx.drawImage(bm, 0, 0, w, h); bx.globalCompositeOperation = 'source-over'
      g.globalAlpha = a; g.drawImage(bs, 0, 0, w, h); g.globalAlpha = 1
    }

    // 蓝闪蝶：飞进来，停在互动位置，扑闪 5 次，碎成星光
    const bez = (p, t) => { const u = 1 - t; return [u * u * u * p[0] + 3 * u * u * t * p[2] + 3 * u * t * t * p[4] + t * t * t * p[6], u * u * u * p[1] + 3 * u * u * t * p[3] + 3 * u * t * t * p[5] + t * t * t * p[7]] }
    const turn = (b, to, f) => { const d = Math.atan2(Math.sin(to - b.rot), Math.cos(to - b.rot)); b.rot += d * f }
    function newBf() {
      const spr = bfGet(); if (!spr || !w) return null
      // 只从屏幕下面 60% 的地方飞进来：左边、右边或者下边
      const T = breathAt(.03), e = R(), off = BF_SPAN * .7, top = h * .4
      const S0 = e < .4 ? [-off, top + R() * h * .5] : e < .8 ? [w + off, top + R() * h * .5] : [w * (.2 + R() * .6), h + off]
      const dx = T.x - S0[0], dy = T.y - S0[1], dist = Math.hypot(dx, dy) || 1, nx = -dy / dist, ny = dx / dist
      const k1 = (R() - .5) * dist * .9, k2 = (R() - .5) * dist * .7
      const lim = Math.min(top, T.y), cy = v => Math.max(lim, v)
      const p = [S0[0], S0[1], S0[0] + dx * .33 + nx * k1, cy(S0[1] + dy * .33 + ny * k1), S0[0] + dx * .7 + nx * k2, cy(S0[1] + dy * .7 + ny * k2), T.x, T.y]
      return { st: 'fly', spr, p, t: 0, dur: Math.max(3500, dist / .08), x: S0[0], y: S0[1], rot: Math.atan2(dx, -dy), o: 1, fp: R() * 6.3, gs: 1, a: 1, seq: null, si: 0, ft: 0, rr: 0, parts: null, bt: 0 }
    }
    function restSeq() {
      const d = [380, 560, 760, 1000, 1300].sort(() => R() - .5).map(x => x * (.9 + R() * .2))
      const seq = [{ k: 0, d: 500 }]
      d.forEach((x, i) => { seq.push({ k: 1, d: x }); seq.push({ k: 0, d: i < 4 ? 150 + R() * 400 : 600 }) })
      return seq
    }
    function burst(b) {
      const s = b.spr, kk = BF_SPAN / s.span, ct = Math.cos(b.rot), sn = Math.sin(b.rot), out = []
      let far = 1; for (const q of s.pts) far = Math.max(far, Math.hypot(q[0], q[1]))
      for (let i = 0; i < 420; i++) {
        const q = s.pts[(R() * s.pts.length) | 0], lx = (q[0] + (R() - .5) * 3) * kk, ly = (q[1] + (R() - .5) * 3) * kk
        const rx = lx * ct - ly * sn, ry = lx * sn + ly * ct, d = Math.hypot(rx, ry) || 1, sp = .02 + R() * .07, rr = R()
        const sh = rr < .1 ? 1 : rr < .22 ? 2 : rr < .34 ? 3 : 0
        const sz = sh === 1 ? 9 + R() * 9 : sh === 2 ? 7 + R() * 7 : sh === 3 ? 4 + R() * 4 : 1.8 + R() * 3.2
        out.push({ x: b.x + rx, y: b.y + ry, vx: rx / d * sp + (R() - .5) * .025, vy: ry / d * sp + (R() - .5) * .025 - .012,
          age: -(1 - Math.hypot(q[0], q[1]) / far) * 450 - R() * 150, life: 1100 + R() * 1600, sz, sh, ci: q[2], tw: R() * 6.3 })
      }
      return out
    }
    function updBf(ms) {
      const b = bf
      if (b.st === 'fly') {
        b.t = Math.min(1, b.t + ms / b.dur)
        const u = b.t * b.t * (3 - 2 * b.t), q = bez(b.p, u), q2 = bez(b.p, Math.min(1, u + .01))
        b.x = q[0]; b.y = q[1] + Math.sin(b.t * b.dur / 1000 * 8.2) * 7 * (1 - u)
        if (Math.hypot(q2[0] - q[0], q2[1] - q[1]) > .01) turn(b, Math.atan2(q2[0] - q[0], q[1] - q2[1]), .12)
        b.fp += ms / 1000 * 6.283 * (4 + 2 * (1 - u))
        b.o = .15 + .85 * (.5 + .5 * Math.cos(b.fp))
        b.gs = Math.pow(1 - u, .6)
        if (b.t >= 1) { b.st = 'rest'; b.gs = 0; b.seq = restSeq(); b.si = 0; b.ft = 0; b.rot = Math.atan2(Math.sin(b.rot), Math.cos(b.rot)); b.rr = b.rot * .35 }
        return
      }
      if (b.st === 'rest') {
        turn(b, b.rr, .08)
        const sg = b.seq[b.si]; b.ft += ms
        const q = Math.min(1, b.ft / sg.d)
        b.o = sg.k ? .15 + .85 * (.5 + .5 * Math.cos(q * 6.283)) : Math.min(1, b.o + ms / 200)
        if (q >= 1) { b.ft = 0; if (++b.si >= b.seq.length) { b.st = 'burst'; b.o = 1; b.parts = burst(b) } }
        return
      }
      b.bt += ms; b.a = Math.max(0, 1 - b.bt / 600)
      let alive = 0
      for (const p of b.parts) {
        p.age += ms
        if (p.age < 0) { alive++; continue }
        if (p.age >= p.life) continue
        alive++; p.x += p.vx * ms; p.y += p.vy * ms; p.vx *= .98; p.vy = p.vy * .98 - .00002 * ms
      }
      if (!alive && !b.a) { bf = null; nextBf = 15000 + R() * 15000 }
    }
    // 有图片时蝴蝶清楚，被雾挡住；没图片时是一个模糊、半透明的影子
    function drawBf(g) {
      const b = bf, s = b.spr, kk = BF_SPAN / s.span, clear = !!fxSrc
      const put = (src, o, a) => {
        const dw = src.width * kk, dh = src.height * kk
        g.save(); g.translate(b.x, b.y); g.rotate(b.rot); g.scale(Math.max(.12, o), 1)
        g.globalAlpha = a; g.drawImage(src, -dw / 2, -dh / 2, dw, dh); g.restore()
      }
      if (b.a > 0) {
        if (b.st === 'fly' && b.gs > .02) {
          const gsrc = clear ? s.mb : s.soft
          for (let i = GH; i >= 1; i--) {
            const o = .15 + .85 * (.5 + .5 * Math.cos(b.fp - i * GH_STEP))
            put(gsrc, o, b.a * GH_A * (clear ? 1 : .5) * (1 - (i - 1) / GH) * b.gs)
          }
        }
        put(clear ? s.cv : s.soft, b.o, b.a * (clear ? 1 : .55))
        if (clear && b.o < .95) put(s.dark, b.o, b.a * (1 - b.o) * .5)
      }
      if (!b.parts) return
      g.save(); g.globalCompositeOperation = 'lighter'
      for (const p of b.parts) {
        if (p.age < 0 || p.age >= p.life) continue
        const t = p.age / p.life, a = Math.pow(1 - t, 1.3) * (.55 + .45 * Math.sin(p.tw + p.age * .018)) * (clear ? 1 : .6)
        if (a <= .01) continue
        const sz = p.sz * (p.sh === 1 || p.sh === 2 ? .75 + .3 * Math.sin(p.tw + p.age * .012) : 1 - t * .5)
        const tint = s.spk[p.ci] ? s.spk[p.ci][p.sh] : s.spk[0][p.sh]
        g.globalAlpha = Math.min(1, a * (1 - t * .8)); g.drawImage(tint, p.x - sz, p.y - sz, sz * 2, sz * 2)
        if (t > .15) { g.globalAlpha = Math.min(1, a * (t - .15) * .9); g.drawImage(flareSprite('255,255,255', p.sh), p.x - sz, p.y - sz, sz * 2, sz * 2) }
      }
      g.restore()
    }

    // 光晕：画在单独的一层（hcv），放在遮罩上面；hz 是白天的光束和光圈，boke 是夜晚的光斑，ht 是走过的时间
    let hcv = null, hcx = null, hz = null, boke = [], ht = 0
    function haloCv() {
      if (!hcv || !hcv.isConnected) { hcv = D.createElement('canvas'); hcv.className = 'rn hl'; host.appendChild(hcv); hcx = hcv.getContext('2d') }
      const W2 = Math.round(w * dpr), H2 = Math.round(h * dpr)
      if (hcv.width !== W2 || hcv.height !== H2) { hcv.width = W2; hcv.height = H2 }
      // 夜晚用滤色叠加：光斑只让下面的画面变亮，不会盖灰
      const bmd = nightNow() ? 'screen' : ''
      if (hcv.style.mixBlendMode !== bmd) hcv.style.mixBlendMode = bmd
      hcx.setTransform(dpr, 0, 0, dpr, 0, 0)
      return hcx
    }
    // 光源：藏在画面外的左上角或右上角，会慢慢移动
    function haloSrc() {
      const r = SF().light === 'r', tt = ht / 1000, dx = Math.sin(tt * .07) * w * .06
      return { x: r ? w * 1.08 + dx : -w * .08 - dx, y: -h * .06 + Math.cos(tt * .05) * h * .04 }
    }
    // 白天：8 道光束；光圈沿着光源到画面中间的线排开：彩虹圈 3 个，多边形光斑 6 个，柔光斑 2 个
    function mkDay() {
      const beams = [], rings = [], K = () => 3500 + R() * 500, shuf = a => a.sort(() => R() - .5)
      for (let i = 0; i < 8; i++) beams.push({ off: (i / 7 - .5) * .9 + (R() - .5) * .08, wd: .5 + R() * 1.1, a0: .3 + R() * .4,
        fq: .25 + R() * .45, ph: R() * 6.3, sw: .02 + R() * .03, sf: .05 + R() * .1, K: K() })
      const add = (t, r, kind, a, ad) => rings.push({ t, r, kind, K: K(), fq: .3 + R() * .5, ph: R() * 6.3, a, ad, af: .2 + R() * .5, aph: R() * 6.3 })
      const ra = shuf([.6, .42, .26]), tp = 1 + (R() - .5) * .1
      add(tp, 62 + R() * 22, 0, ra[0], .3 + R() * .25)
      add(tp + .07 + R() * .05, 44 + R() * 18, 0, ra[1], .3 + R() * .25)
      add(.5 + R() * .1, 26 + R() * 14, 0, ra[2], .3 + R() * .25)
      const pa = shuf([.22, .32, .42, .52, .62, .72])
      ;[.32, .66, .86, 1.32, 1.52, 1.78].forEach((t, i) => add(t + (R() - .5) * .05, 8 + R() * 28, R() < .6 ? 2 : 3, pa[i], .35 + R() * .35))
      for (const t of [.6, 1.24]) add(t + (R() - .5) * .05, 10 + R() * 14, 1, .35 + R() * .3, .3 + R() * .3)
      hz = { w, h, beams, rings }
    }
    // 夜晚：光斑沿着四边排一圈，越靠边越密；边上有两处特别聚集
    function mkBoke() {
      boke = []
      const m0 = Math.min(w, h), Pm = 2 * (w + h)
      const edgeAt = p => {
        p = ((p % Pm) + Pm) % Pm
        if (p < w) return [p, 0, 0, 1]
        p -= w; if (p < h) return [w, p, -1, 0]
        p -= h; if (p < w) return [w - p, h, 0, -1]
        p -= w; return [0, h - p, 1, 0]
      }
      const s1 = R() * Pm, s2 = s1 + Pm * (.3 + R() * .4)
      const gauss = () => Math.sqrt(-2 * Math.log(R() + 1e-6)) * Math.cos(R() * 6.283)
      const n = Math.round(30 + w * h / 12000), nc = Math.round(n * .45)
      for (let i = 0; i < n; i++) {
        const inC = i < nc, r = 11 + R() * 9 + (R() < .1 ? 8 + R() * 6 : 0), gap = inC ? .5 : .85
        let x = 0, y = 0
        for (let t = 0; t < 14; t++) {
          const p = inC ? (i % 2 ? s1 : s2) + gauss() * Pm * .045 : R() * Pm
          const d = (inC ? Math.pow(R(), 2.2) * .3 : Math.pow(R(), 1.8) * .46) * m0
          const [ex, ey, nx, ny] = edgeAt(p)
          x = ex + nx * d; y = ey + ny * d
          if (boke.every(b => Math.hypot(b.x - x, b.y - y) > (b.r + r) * gap)) break
        }
        const dc = Math.min(x, w - x, y, h - y) / (m0 * .5)
        boke.push({ x, y, r, col: nightCol(), ph: R() * 6.3, fq: .3 + R() * .7, a: (.4 + R() * .4) * (1 - .45 * Math.min(1, dc)), wa: 1 + R() * 2.5, wf: .04 + R() * .08 })
      }
    }
    function drawHalo() {
      if (!w) return
      const hx = haloCv(), tt = ht / 1000
      hx.save(); hx.setTransform(1, 0, 0, 1, 0, 0); hx.clearRect(0, 0, hcv.width, hcv.height); hx.restore()
      hx.globalCompositeOperation = 'lighter'
      if (nightNow()) {
        if (!boke.length) mkBoke()
        for (const b of boke) {
          const x = b.x + Math.sin(tt * b.wf * 6.283 + b.ph) * b.wa, y = b.y + Math.cos(tt * b.wf * 5.1 + b.ph * 1.3) * b.wa
          const sc = 1 + .12 * Math.sin(tt * b.fq + b.ph), s = bokehSprite(b.col), d = b.r * 2 * sc * (s.k || 1)
          hx.globalAlpha = Math.min(1, b.a * (.85 + .15 * Math.sin(tt * b.fq * 1.3 + b.ph * 2)))
          hx.drawImage(s, x - d / 2, y - d / 2, d, d)
        }
      } else {
        if (!hz || hz.w !== w || hz.h !== h) mkDay()
        const S0 = haloSrc(), cx = w / 2, cy = h / 2, base = Math.atan2(cy - S0.y, cx - S0.x), L = Math.hypot(w, h) * 1.4
        for (const b of hz.beams) {
          const al = b.a0 * Math.pow(.5 + .5 * Math.sin(tt * b.fq + b.ph), 2); if (al < .005) continue
          const sp = beamSprite(b.K), ang = base + b.off + Math.sin(tt * b.sf + b.ph) * b.sw
          hx.save(); hx.translate(S0.x, S0.y); hx.rotate(ang); hx.scale(L / 320, b.wd); hx.globalAlpha = al
          hx.drawImage(sp, -sp.pad, -sp.pad - sp.mid); hx.restore()
        }
        for (const r of hz.rings) {
          const x = S0.x + (cx - S0.x) * r.t, y = S0.y + (cy - S0.y) * r.t
          const sc = 1 + .25 * Math.sin(tt * r.fq + r.ph), s = ringSprite(r.K, r.kind), d = r.r * 2 * sc * (s.k || 1)
          hx.globalAlpha = Math.min(1, r.a * (1 - r.ad * (.5 + .5 * Math.sin(tt * r.af + r.aph)))); hx.drawImage(s, x - d / 2, y - d / 2, d, d)
        }
      }
      hx.globalAlpha = 1; hx.globalCompositeOperation = 'source-over'
    }

    // 手指擦一笔：两侧挂几颗水珠（飞雪是碎冰），跟着这一笔一起淡掉
    function rub(x0, y0, x1, y1) {
      const lw = Math.max(6, +SF().brush || 16), dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1
      const nx = -dy / len, ny = dx / len, d = []
      for (let i = 0, n = Math.max(1, Math.round(len / 6)); i < n; i++) {
        const t = (i + R()) / n
        for (const sd of [1, -1]) {
          if (R() > .5) continue
          const off = lw / 2 + R() * 2.5
          d.push([x0 + dx * t + nx * off * sd, y0 + dy * t + ny * off * sd, wet ? .9 + R() * 1.6 : .5 + R() * 1.2])
        }
      }
      tw.push({ x0, y0, x1, y1, lw, t: now(), a: 1, d })
      if (tw.length > 1500) tw.splice(0, tw.length - 1500)
      if (!raf) idle()
    }
    // 动画停着时，单独刷新画面，直到擦痕全部恢复
    function idle() {
      if (hraf || raf) return
      const tick = t => {
        hraf = 0
        if (raf || !isOpen()) return
        if (!hlast || t - hlast >= 41) { hlast = t; draw() }
        if (tw.length) hraf = W.requestAnimationFrame(tick)
      }
      hraf = W.requestAnimationFrame(tick)
    }
    function paintRub(g, n) {
      const t0 = now()
      tw = tw.filter(s => t0 - s.t < HOLD + BACK)
      tmx.save(); tmx.setTransform(1, 0, 0, 1, 0, 0); tmx.clearRect(0, 0, tm.width, tm.height); tmx.restore()
      if (!tw.length) return
      tmx.lineCap = 'round'
      const col = n ? '205,220,240' : '255,255,255'
      for (const s of tw) {
        const age = t0 - s.t
        s.a = age < HOLD ? 1 : Math.max(0, 1 - (age - HOLD) / BACK)
        tmx.strokeStyle = `rgba(0,0,0,${s.a.toFixed(3)})`; tmx.lineWidth = s.lw
        tmx.beginPath(); tmx.moveTo(s.x0, s.y0); tmx.lineTo(s.x1, s.y1); tmx.stroke()
        g.globalAlpha = s.a
        for (const [x, y, r] of s.d) {
          if (wet) g.drawImage(sprite(), x - r, y - r, r * 2, r * 2.1)
          else if (mode === 'snow') { g.fillStyle = `rgba(${col},.7)`; g.fillRect(x - r / 2, y - r / 2, r, r) }
        }
      }
      g.globalAlpha = 1
      g.globalCompositeOperation = 'destination-out'; g.drawImage(tm, 0, 0, w, h); g.globalCompositeOperation = 'source-over'
    }

    // 尺寸变了就重建所有画布
    function size(force) {
      const r = host.getBoundingClientRect(); if (!r.width || !r.height) return
      if (!force && Math.abs(r.width - w) < 1 && Math.abs(r.height - h) < 1) return
      w = r.width; h = r.height
      dpr = Math.min(1.5, W.devicePixelRatio || 1)
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); c.setTransform(dpr, 0, 0, dpr, 0, 0)
      mk = mkc(Math.ceil(w), Math.ceil(h)); m = mk.getContext('2d', { willReadFrequently: true })
      m.fillStyle = '#fff'; m.fillRect(0, 0, w, h)
      bk = mkc(w * dpr, h * dpr); k = bk.getContext('2d'); k.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (wetAlloc) {
        cap = Math.min(1400, Math.round(w * h / 60)); dens = Math.round(cap * .75)
        for (let i = 0; i < dens; i++) bead(k, R() * w, R() * h, beadR())
      }
      // 擦过的地方：永久擦掉雾和水珠。触碰打开时，保存的擦痕暂时不显示
      pm = null; wl = []; wL = null
      const s = SF(), list = Array.isArray(s.wipe) ? s.wipe : []
      if (!hand && fxSrc && s.wipeOn && list.length) {
        wL = cover(fxSrc.iw, fxSrc.ih, w, h)
        pm = mkc(Math.ceil(w), Math.ceil(h)); strokePaths(pm.getContext('2d'), list, wL, true)
        wl = list.filter(x => !x.e)
        cut(m)
        if (wetAlloc) { cut(k); edgeBeads(k, wl, wL, 1); cut(k) }
      }
      if (mode === 'snow') {
        ft = mkc(Math.ceil(w), Math.ceil(h)); ftc = ft.getContext('2d')
        bm = mkc(Math.ceil(w), Math.ceil(h)); bmc = bm.getContext('2d')
        bs = mkc(Math.ceil(w), Math.ceil(h)); bx = bs.getContext('2d')
        mkFrost()
      }
      if (mode === 'halo') { hz = null; boke = [] }
      if (hand || pet) { gl = mkc(w * dpr, h * dpr); gx = gl.getContext('2d'); gx.setTransform(dpr, 0, 0, dpr, 0, 0) }
      if (hand) { tm = mkc(w * dpr, h * dpr); tmx = tm.getContext('2d'); tmx.setTransform(dpr, 0, 0, dpr, 0, 0); tw = [] }
      drops = []; seedStuck()
      draw()
    }
    function draw() {
      if (!mk) return
      const n = nightNow()
      wet = wetNow()
      c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.clearRect(0, 0, w, h)
      // 玻璃这一层：雾、水珠、雨滴、冰霜、哈气。触碰打开或有蝴蝶时先画到 gl，再盖到蝴蝶上面
      const sep = hand || (!!bf && !!gl)
      const g = sep ? gx : c
      if (sep) { g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, w, h) }
      if (fxSrc && fxSrc.blurCv) {
        const L = cover(fxSrc.iw, fxSrc.ih, w, h)
        g.drawImage(fxSrc.blurCv, L.x, L.y, L.w, L.h)
        g.globalCompositeOperation = 'destination-in'; g.drawImage(mk, 0, 0, w, h)
        g.globalCompositeOperation = 'source-over'
        g.globalAlpha = fa(); g.drawImage(mk, 0, 0, w, h); g.globalAlpha = 1
      } else if (hand) {
        g.globalAlpha = n ? .22 : .35; g.drawImage(mk, 0, 0, w, h); g.globalAlpha = 1
      }
      if (wet) {
        g.drawImage(bk, 0, 0, w, h)
        for (const d of drops) {
          const lg = g.createLinearGradient(0, d.y - d.r * 6, 0, d.y)
          lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(1, 'rgba(255,255,255,.22)')
          g.strokeStyle = lg; g.lineWidth = d.r * .5; g.lineCap = 'round'
          g.beginPath(); g.moveTo(d.x, d.y - d.r * 6); g.lineTo(d.x, d.y - d.r * .5); g.stroke()
          g.drawImage(dsp, d.x - d.r, d.y - d.r * 1.2, d.r * 2, d.r * 2.4)
        }
      }
      if (mode === 'snow') {
        if (!fr || frN !== n) mkFrost()
        if (breath) paintBreath()
        ftc.globalCompositeOperation = 'source-over'; ftc.clearRect(0, 0, w, h); ftc.drawImage(fr, 0, 0, w, h)
        ftc.globalCompositeOperation = 'destination-out'; frostMask(ftc, w, h, G)
        if (breath) { ftc.globalAlpha = Math.min(1, breath.s * 1.1); ftc.drawImage(bm, 0, 0, w, h); ftc.globalAlpha = 1 }
        ftc.globalCompositeOperation = 'source-over'
        g.drawImage(ft, 0, 0, w, h)
        if (breath && breath.s > .01) layBreath(g, x => { x.fillStyle = n ? 'rgb(225,233,244)' : 'rgb(240,244,250)'; x.fillRect(0, 0, w, h) }, (n ? .26 : .34) * breath.s)
      }
      // 先画蝴蝶和星光，再把玻璃盖上去：只有擦过的地方能看到
      if (sep) { if (hand) paintRub(gx, n); if (bf) drawBf(c); c.drawImage(gl, 0, 0, w, h) }
      if (mode === 'halo') drawHalo()
      // 飘落的雪和花瓣、粘住的花瓣，都在玻璃外面
      if (mode === 'snow') for (let L = 0; L < 3; L++) for (const f of flakes) if (f.L === L) drawFlake(c, f, n)
      if (pet) {
        for (let L = 0; L < 3; L++) for (const p of fall) if (p.L === L) drawFall(c, p, n)
        for (const p of stuck) drawStuck(c, p, n)
      }
    }
    function step(t) {
      raf = W.requestAnimationFrame(step)
      if (last && t - last < 41) return   // 每秒 24 帧
      const dt = last ? Math.min(3, (t - last) / 16.67) : 1; last = t
      if (!m) return
      const ms = dt * 16.67
      wet = wetNow()
      m.fillStyle = `rgba(255,255,255,${Math.min(.06, .0045 * dt)})`; m.fillRect(0, 0, w, h)
      cut(m)   // 擦过的地方不重新起雾
      const wd = WIND * windDir()
      // 水珠慢慢长回来，雨滴往下滑，留下水痕
      if (wet) {
        const n = Math.floor((dens < cap ? 1 : .2) * dt + R())
        for (let i = 0; i < n; i++) { const x = R() * w, y = R() * h; if (fogAt(x, y) > 210) { bead(k, x, y, beadR()); dens++ } }
        const maxN = h > 500 ? 3 : 2
        if (drops.length < maxN && R() < .006 * dt) drops.push({ x: 10 + R() * (w - 20), y: -6 - R() * 10, r: 3.4 + R() * 2.4, vy: 0, stall: R() * 30, ph: R() * 6 })
        for (let i = drops.length - 1; i >= 0; i--) {
          const d = drops[i]
          if (d.stall > 0) { d.stall -= dt; continue }
          d.vy = Math.min(d.vy + .05 * dt, .5 + d.r * .25)
          if (R() < .008 * dt) { d.stall = 8 + R() * 30; d.vy = 0 }
          const px = d.x, py = d.y
          d.y += d.vy * dt; d.x += Math.sin(d.y / 18 + d.ph) * .18 * dt
          wipe(px, py, d.x, d.y, d.r * 1.1)
          if (d.y - d.r * 3 > h) drops.splice(i, 1)
        }
      }
      if (mode === 'snow') {
        // 冰霜：大约 20 秒从薄长到厚；每 12～20 秒来一次哈气，持续约 5 秒，霜跟着变淡
        if (breath) {
          breath.t += dt / 300
          G = Math.max(.35, G - .35 * dt / 300)
          if (breath.t >= 1) { breath = null; nextBreath = 720 + R() * 480 }
        } else {
          G = Math.min(1, G + .65 * dt / 1200)
          nextBreath -= dt
          if (nextBreath <= 0) breath = newBreath()
        }
        const cnt = [0, 0, 0]; for (const f of flakes) cnt[f.L]++
        for (let L = 0; L < 3; L++) if (cnt[L] < LIM_S[L] && R() < RATE_S[L] * dt) flakes.push(mkFlake(L, w, h, 1))
        for (let i = flakes.length - 1; i >= 0; i--) {
          const f = flakes[i]
          f.y += f.vy * dt; f.sp += f.fq * dt
          f.x += (Math.sin(f.sp) * f.sw + f.vy * wd) * dt
          if (f.y - f.r * 3 > h || (wd < 0 ? f.x < -f.r * 3 : f.x > w + f.r * 3)) flakes.splice(i, 1)
        }
      }
      if (pet) {
        const cnt = [0, 0, 0]; for (const p of fall) cnt[p.L]++
        for (let L = 0; L < 3; L++) if (cnt[L] < LIM_P[L] && R() < RATE_P[L] * dt) fall.push(mkPetal(L, w, h, 1))
        for (let i = fall.length - 1; i >= 0; i--) {
          const p = fall[i]
          p.y += p.vy * dt; p.ph += p.vp * dt; p.rot += p.vr * dt; p.sp += p.fq * dt
          p.x += (Math.sin(p.sp) * p.sw + p.vy * wd) * dt
          if (p.y - p.sz > h || (wd < 0 ? p.x < -p.sz : p.x > w + p.sz)) fall.splice(i, 1)
        }
        // 粘住的花瓣：偶尔有新的粘上来；偶尔有一片慢慢滑落，留下水痕，最多 5 片
        if (stuck.length < 5 && R() < .0012 * dt) { const p = mkStuck(w, h, 1); p.a = 0; stuck.push(p) }
        for (let i = stuck.length - 1; i >= 0; i--) {
          const p = stuck[i]
          if (p.a < 1) p.a = Math.min(1, p.a + dt / 24)
          if (!p.vy && R() < .0006 * dt) p.vy = .08 + R() * .1
          if (!p.vy) continue
          p.y += p.vy * dt
          wipe(p.x, p.y - p.vy * dt, p.x, p.y, p.sz * .3)
          if (p.y - p.sz > h) stuck.splice(i, 1)
        }
        // 蓝闪蝶：飞完一只，过 15～30 秒再来一只
        if (bf) updBf(ms)
        else if ((nextBf -= ms) <= 0) { bf = newBf(); if (!bf) nextBf = 800 }
      }
      if (mode === 'halo') ht += ms
      draw()
    }
    // 手指擦玻璃：整个侧边栏都能擦，顶部的按钮除外；可以多根手指同时擦
    const sideEl = host.parentElement, ptr = new Map()
    const pos = e => { const r = host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
    function pDown(e) {
      if (e.target.closest && e.target.closest('.ts-top')) return
      e.preventDefault(); e.stopPropagation()
      try { sideEl.setPointerCapture(e.pointerId) } catch (er) {}
      const p = pos(e); ptr.set(e.pointerId, p); rub(p[0], p[1], p[0] + .01, p[1])
    }
    function pMove(e) {
      const q = ptr.get(e.pointerId); if (!q) return
      e.preventDefault(); e.stopPropagation()
      const p = pos(e); if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 2) return
      rub(q[0], q[1], p[0], p[1]); ptr.set(e.pointerId, p)
    }
    const pUp = e => { ptr.delete(e.pointerId) }
    const PEV = [['pointerdown', pDown], ['pointermove', pMove], ['pointerup', pUp], ['pointercancel', pUp]]
    if (hand && sideEl) PEV.forEach(([t, f]) => sideEl.addEventListener(t, f))
    const ro = W.ResizeObserver ? new W.ResizeObserver(() => size(false)) : null
    if (ro) ro.observe(host)
    size(true)
    return {
      // 打开侧边栏：重新粘花瓣，先撒一些雪和花瓣；霜从偏薄开始长，2～4 秒后第一次哈气；2.5～5 秒后飞来第一只蝴蝶
      start() {
        if (raf) return
        if (hraf) { W.cancelAnimationFrame(hraf); hraf = 0 }
        seedStuck()
        if (mode === 'snow') { flakes = spread([21, 14, 7], mkFlake); G = .5; breath = null; nextBreath = 120 + R() * 120 }
        if (pet) { fall = spread([3, 3, 1], mkPetal); bf = null; nextBf = 2500 + R() * 2500 }
        last = 0; raf = W.requestAnimationFrame(step)
      },
      // 静止：冰霜停在中等厚度，没有哈气和蝴蝶；雪和花瓣按远中近各留几片不动；触碰照样能擦
      stop() {
        if (raf) { W.cancelAnimationFrame(raf); raf = 0 }
        breath = null; G = .7; bf = null
        flakes = mode === 'snow' ? spread([16, 8, 3], mkFlake) : []
        fall = pet ? spread([4, 3, 1], mkPetal) : []
        draw()
        if (tw.length) idle()
      },
      destroy() {
        if (raf) { W.cancelAnimationFrame(raf); raf = 0 }
        if (hraf) { W.cancelAnimationFrame(hraf); hraf = 0 }
        if (hand && sideEl) PEV.forEach(([t, f]) => sideEl.removeEventListener(t, f))
        if (ro) ro.disconnect(); cv.remove()
        if (hcv) hcv.remove()
      },
    }
  }

  // ---------- 12.10 底图：清晰图做底，模糊图给雾面用 ----------
  function fxBgMake() {
    if (!side || $('#tsx-bg', side)) return
    const bg = D.createElement('div'); bg.id = 'tsx-bg'; bg.setAttribute('aria-hidden', 'true')
    bg.innerHTML = '<div class="bgs"></div><div class="sh"></div>'
    side.insertBefore(bg, side.firstChild)
    fxBgPaint(); fxResetRain()
  }
  function fxBgPaint() {
    root.classList.toggle('tsx-img', !!fxSrc)
    const b = $('#tsx-bg .bgs'); if (b) b.style.backgroundImage = fxSrc ? `url("${String(fxSrc.url).replace(/"/g, '%22')}")` : ''
  }
  async function fxBake() {
    const s = SF(), my = ++fxTok
    const drop = () => { if (fxSrc) revoke(fxSrc.url); fxSrc = null }
    if (!s.img) { drop(); fxBgPaint(); return fxResetRain() }
    const im = await loadImg(s.img); if (my !== fxTok) return
    if (!im || !im.naturalWidth) { drop(); fxBgPaint(); toast('侧边栏背景图读不出来，可能文件被删了', 'warning'); return fxResetRain() }
    const iw = im.naturalWidth, ih = im.naturalHeight, br = s.bright / 100
    const bw = 540, bh = Math.round(ih * bw / iw), sb = sideBox()
    const blurCv = blurImg(im, bw, bh, +s.blur * bw / Math.max(1, sb.w), br)
    let url = s.img
    if (Math.abs(br - 1) > .01) url = (await toUrl(blurImg(im, iw, ih, 0, br))) || s.img
    if (my !== fxTok) { revoke(url); return }
    drop(); fxSrc = { iw, ih, url, blurCv }
    fxBgPaint(); fxResetRain()
  }
  const fxBakeSoon = () => { clearTimeout(fxBakeT); fxBakeT = setTimeout(fxBake, 250) }
  // 遮罩：白天白色，夜晚黑色并自动加深
  function fxShade() {
    const a = Math.min(.8, Math.max(0, +SF().shade / 100))
    setVar('--tsx-shd', a.toFixed(2))
    setVar('--tsx-shn', Math.min(.9, a * 1.3).toFixed(2))
  }
  // 有图片、选了水汽以外的特效、或者打开了触碰，才画特效；特效出错时只提示原因，不影响侧边栏的其他功能
  function fxResetRain() {
    if (rain) { try { rain.destroy() } catch (e) {} rain = null }
    const bg = $('#tsx-bg')
    if (bg) $$('canvas.hl', bg).forEach(x => x.remove())
    const need = !!fxSrc || fxMode() !== 'mist' || handOn()
    if (bg) bg.classList.toggle('fx', need)
    if (!need || !bg) return
    try { rain = Rain(bg); fxSync() }
    catch (e) {
      console.error('[侧边栏美化] 特效出错', e)
      try { if (rain) rain.destroy() } catch (e2) {}
      rain = null; $$('canvas.rn', bg).forEach(x => x.remove())
      toast('特效出错：' + why(e) + '（图片不受影响，可以先换一个特效）', 'error', { timeOut: 10000 })
    }
  }
  // 动画只在侧边栏打开时运行；关掉动画时画面静止
  function fxSync() {
    if (!rain) return
    try { if (SF().drops && !reduce() && isOpen() && !D.hidden) rain.start(); else rain.stop() }
    catch (e) { console.error('[侧边栏美化] 特效出错', e) }
  }

  // ---------- 12.11 存图：存进酒馆的图片文件夹，设置里只记路径 ----------
  const blobB64 = blob => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1] || ''); fr.onerror = () => r(''); fr.readAsDataURL(blob) })
  // fmt 不写时存成 jpg；蝴蝶和方形头像要保留透明背景，存成 png
  async function upload(blob, fmt) {
    const c = ctx(), b64 = await blobB64(blob); if (!c || !b64) return ''
    try {
      const r = await fetch('/api/images/upload', { method: 'POST', headers: c.getRequestHeaders(), body: JSON.stringify({ image: b64, format: fmt || 'jpg', ch_name: FOLDER, filename: (fmt === 'png' ? 'img_' : 'side_') + Date.now() }) })
      if (!r.ok) return ''
      const j = await r.json()
      return j && j.path ? String(j.path) : ''
    } catch (e) { return '' }
  }
  // 只删这个脚本自己存的图
  async function delImg(p) {
    if (!p || /^data:/.test(p) || !String(p).includes(FOLDER)) return
    try { await fetch('/api/images/delete', { method: 'POST', headers: hdrs(), body: JSON.stringify({ path: p }) }) } catch (e) {}
  }

  // ==================== 13. 编辑侧边栏美化、裁剪图片、调整聊天背景（共用 tsx-pop 这一个页面） ====================
  // ---------- 13.1 页面和状态 ----------
  // crop 正在裁剪或调整背景；drawSt 正在编辑侧边栏美化（擦玻璃）；cbSt 正在调整聊天背景；fxPv 编辑时预览了另一种日夜
  let crop = null, drawSt = null, cbSt = null, drawRaf = 0, rbT = 0, fxBusy = false, fxPv = false
  const pts = new Map()
  const fxEl = () => layer('tsx-pop', 'fit', el => {
    el.addEventListener('click', fxPopClick)
    el.addEventListener('input', e => { const r = e.target.closest && e.target.closest('[data-fxr]'); if (r) fxRange(r) })
    el.addEventListener('change', e => fxChange(e.target))
    el.addEventListener('pointerdown', fxDown)
    el.addEventListener('pointermove', fxMove, { passive: false })
    el.addEventListener('pointerup', fxUp)
    el.addEventListener('pointercancel', fxUp)
    el.addEventListener('wheel', fxWheel, { passive: false })
  })
  const fxPopOn = () => lyOn(D.getElementById('tsx-pop'))

  // ---------- 13.2 打开和关闭 ----------
  // 编辑区的形状：默认按侧边栏的比例；arIn 是高 ÷ 宽。尽量占满页面剩下的高度
  function fxFit(arIn) {
    const el = fxEl(), sb = sideBox(), ar = arIn || sb.h / sb.w
    const ed = $('.tsx-ed', el), ctl = $('.tsx-ctl', el), h0 = $('.hd', el), cs = W.getComputedStyle(el)
    const pl = parseFloat(cs.paddingLeft) || 0, pr = parseFloat(cs.paddingRight) || 0, pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0
    const gap = parseFloat(cs.rowGap) || 10, vh = W.visualViewport ? W.visualViewport.height : W.innerHeight
    const innerW = Math.max(160, el.clientWidth - pl - pr)
    const maxH = vh - 20 - pt - pb - (h0 ? h0.offsetHeight : 0) - (ctl ? ctl.offsetHeight : 0) - gap * 2
    let h = Math.max(160, Math.min(maxH, innerW * ar)), w = h / ar
    if (w > innerW) { w = innerW; h = w * ar }
    w = Math.round(w); h = Math.round(h)
    ed.style.width = w + 'px'; ed.style.height = h + 'px'
    return { w, h, ar, sb }
  }
  // 裁剪、调整背景、裁剪头像：标题、编辑区、下面一块按钮和拖动条
  function fxOpen(title, ctl, ar) {
    if (cbSt) { clearTimeout(cbSt.t); save(); cbSt = null }
    if (dim) dim.classList.remove('cb')
    const el = fxEl()
    el.innerHTML = hd(title) + `<div class="tsx-ed"></div><div class="tsx-ctl">${ctl}</div>`
    lyOpen(el, fxBack); el.scrollTop = 0
    return fxFit(ar)
  }
  function fxClose() {
    const el = D.getElementById('tsx-pop'); if (!lyOn(el)) return
    if (cbSt) { clearTimeout(cbSt.t); save() }
    crop = null; drawSt = null; cbSt = null; pts.clear()
    // 预览过另一种日夜：恢复成现在的
    if (fxPv) { fxPv = false; palPreview = null; applyNight(); applyPal() }
    if (dim) dim.classList.remove('cb')
    lyClose(el, () => { if (!lyOn(el)) el.innerHTML = '' })
    fxHead()
  }
  // 右上角的 × 和空白处：编辑侧边栏美化时保存擦痕；裁剪时不保存；调整背景时自动保存
  function fxBack() { if (drawSt && drawSt.fx && drawSt.g) drawOk(); else fxClose() }

  // ---------- 13.3 调整聊天背景：框和屏幕一样的比例，框里就是聊天背景显示的范围 ----------
  const CB_SL = [['b', '模糊', 0, 20, 1, 'px'], ['l', '亮度', 30, 150, 5, '%']]
  function cbOpen(key) {
    if (!key) return
    drawSt = null; pts.clear(); crop = { pending: true }
    const v = cbAdjOf(key)
    const z = fxOpen('调整背景', `<div class="note c">双指缩放，单指拖动图片<br>框里就是聊天背景显示的范围，调整后自动保存</div>
      <div class="tsx-grid">${CB_SL.map(([k, zh, mn, mx, st, u]) => `<label class="tsx-rg"><span>${zh}</span><input type="range" min="${mn}" max="${mx}" step="${st}" value="${v[k]}" data-cbr="${k}"><b>${v[k]}${u}</b></label>`).join('')}</div>
      <div class="btns"><button type="button" data-cbb="reset">恢复默认</button><button type="button" class="pri" data-cbb="ok">完成</button></div>`, W.innerHeight / Math.max(1, W.innerWidth))
    const st = cbSt = { key, t: 0 }
    if (dim) dim.classList.add('cb')
    const el = fxEl(), box = $('.tsx-ed', el), ctl = $('.tsx-ctl', el)
    box.classList.add('tsx-crop'); box.innerHTML = '<img alt="" draggable="false">'
    const img = $('img', box)
    // 改数值：马上显示在聊天背景上；停手 0.4 秒后保存
    const put = o => {
      if (cbSt !== st) return
      const s = S(); s.cbAdj = Object.assign({}, s.cbAdj); s.cbAdj[key] = Object.assign({}, cbAdjOf(key), o)
      applyCardBg(); clearTimeout(st.t); st.t = setTimeout(save, 400)
    }
    // 框里的预览也跟着模糊和变亮暗（模糊按框和屏幕的比例缩小）
    const filt = () => {
      const o = cbAdjOf(key), b = o.b * z.w / Math.max(1, W.innerWidth)
      img.style.filter = o.b > 0 || o.l !== 100 ? `blur(${b.toFixed(2)}px) brightness(${(o.l / 100).toFixed(2)})` : ''
    }
    const paint = () => {
      const o = cbAdjOf(key)
      CB_SL.forEach(([k, , , , , u]) => { const r = $(`[data-cbr="${k}"]`, ctl); if (!r) return; r.value = o[k]; const b = r.parentElement.querySelector('b'); if (b) b.textContent = o[k] + u })
    }
    img.onload = () => {
      if (cbSt !== st) return
      const iw = img.naturalWidth, ih = img.naturalHeight, base = Math.max(z.w / iw, z.h / ih), zz = Math.min(5, Math.max(1, v.z / 100)), s = base * zz
      crop = { img, box, Vw: z.w, Vh: z.h, w: iw, h: ih, base, z: zz, x: v.x / 100 * (z.w - iw * s), y: v.y / 100 * (z.h - ih * s), g: null,
        // 每次拖动或缩放后，换算成聊天背景的大小和截取位置
        after() {
          const s2 = this.base * this.z, ex = this.Vw - this.w * s2, ey = this.Vh - this.h * s2
          put({ z: Math.round(this.z * 100), x: Math.abs(ex) > .5 ? Math.round(this.x / ex * 100) : 50, y: Math.abs(ey) > .5 ? Math.round(this.y / ey * 100) : 50 })
        } }
      filt(); cropDraw()
    }
    // 原图读不出来时用缩略图
    img.onerror = () => {
      if (img.dataset.fb) { toast('角色图片读不出来', 'warning'); return fxClose() }
      img.dataset.fb = '1'; img.src = '/thumbnail?type=avatar&file=' + encodeURIComponent(key)
    }
    img.src = '/characters/' + encodeURIComponent(key)
    ctl.addEventListener('input', e => {
      const r = e.target.closest && e.target.closest('[data-cbr]'); if (!r) return
      e.stopPropagation(); put({ [r.dataset.cbr]: +r.value }); paint(); filt()
    })
    ctl.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-cbb]'); if (!b || cbSt !== st) return
      e.stopPropagation()
      if (b.dataset.cbb === 'ok') return fxClose()
      // 恢复默认：铺满屏幕、居中、不模糊、原亮度
      const s = S(); s.cbAdj = Object.assign({}, s.cbAdj); delete s.cbAdj[key]
      const c = crop
      if (c && c.img) { c.z = 1; c.x = (c.Vw - c.w * c.base) / 2; c.y = (c.Vh - c.h * c.base) / 2; cropDraw() }
      else { applyCardBg(); save() }
      paint(); filt()
    })
  }

  // ---------- 13.4 裁剪侧边栏图片：按侧边栏的形状裁（调整背景、裁剪头像也用这里的拖动和缩放） ----------
  function cropStart(url) {
    drawSt = null; pts.clear(); crop = { pending: true }
    const z = fxOpen('裁剪图片', `<div class="note c">双指缩放，单指拖动，调整图片</div>
      <div class="btns"><button type="button" data-fxa="cancel">取消</button><button type="button" class="pri" data-fxa="ok">确定</button></div>`)
    const box = $('.tsx-ed', fxEl()); box.classList.add('tsx-crop'); box.innerHTML = '<img alt="" draggable="false">'
    const img = $('img', box)
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight, base = Math.max(z.w / w, z.h / h)
      crop = { img, box, Vw: z.w, Vh: z.h, w, h, base, z: 1, x: (z.w - w * base) / 2, y: (z.h - h * base) / 2, g: null }
      cropDraw()
    }
    img.onerror = () => { crop = null; toast('图片读不出来，换一张试试', 'warning'); fxClose() }
    img.src = url
  }
  function cropDraw() {
    const c = crop; if (!c || !c.img) return
    const s = c.base * c.z
    c.x = Math.min(0, Math.max(c.Vw - c.w * s, c.x)); c.y = Math.min(0, Math.max(c.Vh - c.h * s, c.y))
    c.img.style.width = c.w * s + 'px'; c.img.style.height = c.h * s + 'px'
    c.img.style.transform = `translate(${c.x}px,${c.y}px)`
    // 调整背景：第一次画好之后，每次拖动或缩放都换算成聊天背景的大小和截取位置
    if (c.after) { if (c.ready) c.after(); else c.ready = true }
  }
  function gesture() {
    const c = crop; if (!c || !c.img) return
    const p = [...pts.values()]
    if (p.length >= 2) {
      const r = c.box.getBoundingClientRect()
      c.g = { pinch: true, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1, z: c.z, x: c.x, y: c.y, mx: (p[0].x + p[1].x) / 2 - r.left, my: (p[0].y + p[1].y) / 2 - r.top }
    } else if (p.length === 1) c.g = { pinch: false, sx: p[0].x, sy: p[0].y, ox: c.x, oy: c.y }
    else c.g = null
  }
  // 确定：先把图片存好；之后重画特效、回到编辑侧边栏美化，这两步出错只单独提示
  async function cropOk() {
    const c = crop; if (!c || !c.img || c.after || fxBusy) return
    fxBusy = true
    const ok = $('[data-fxa="ok"]', fxEl()); if (ok) { ok.disabled = true; ok.textContent = '保存中…' }
    try {
      // 按屏幕实际像素保存：侧边栏宽度 × 屏幕像素比，宽度 720～1440px
      const sb = sideBox(), dpr = Math.min(3, W.devicePixelRatio || 1)
      const OW = Math.min(1440, Math.max(720, Math.round(sb.w * dpr))), OH = Math.round(OW * c.Vh / c.Vw)
      const s = c.base * c.z, cv = mkc(OW, OH), g = cv.getContext('2d')
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'
      g.drawImage(c.img, -c.x / s, -c.y / s, c.Vw / s, c.Vh / s, 0, 0, OW, OH)
      const blob = await new Promise(r => { try { cv.toBlob(r, 'image/jpeg', .92) } catch (e) { r(null) } })
      let path = blob ? await upload(blob) : ''
      if (!path) {
        // 酒馆没有存图接口：退回存进设置，清晰度低一些
        const sw = Math.min(OW, 1080), small = mkc(sw, Math.round(sw * OH / OW))
        small.getContext('2d').drawImage(cv, 0, 0, small.width, small.height)
        path = small.toDataURL('image/jpeg', .85)
        toast('没能存进酒馆的图片文件夹，暂时存进设置里，清晰度会低一些', 'warning', { timeOut: 8000 })
      }
      const st0 = SF(), old = st0.img
      st0.img = path; delete st0.wipe; save()
      if (old && old !== path) delImg(old)
    } catch (e) {
      console.error('[侧边栏美化] 存图失败', e)
      toast('保存失败：' + why(e), 'error', { timeOut: 10000 })
      if (ok) { ok.disabled = false; ok.textContent = '确定' }
      fxBusy = false
      return
    }
    crop = null; pts.clear(); fxBusy = false
    toast('侧边栏背景已更新', 'success')
    try { await fxBake() } catch (e) { toast('图片已保存，但特效刷新出错：' + why(e), 'warning', { timeOut: 10000 }) }
    fxEdit().catch(e => { toast('图片已保存，但编辑页打不开：' + why(e), 'warning', { timeOut: 10000 }); fxClose() })
  }

  // ---------- 13.5 编辑侧边栏美化的左栏：上传图片 → 动画、擦玻璃开关 → 特效 → 当前特效的设置 ----------
  const rngPop = (zh, key, min, max, step, unit, v) => `<label class="tsx-rg"><span>${zh}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-fxr="${key}"><b>${v}${unit}</b></label>`
  const swLine = (zh, attr, ck, dis) => `<div class="sl${dis ? ' dis' : ''}"><span class="fl">${zh}</span><span class="v"></span>${SW(attr, ck, dis)}</div>`
  const fxName = k => (FX_NAMES.find(x => x[0] === k) || FX_NAMES[0])[1]
  // 特效按钮的图标：水滴（水汽）、蝴蝶（落花）、雪花（飞雪）、灯泡（光晕）
  const FXI = (body, line) => `<svg viewBox="0 0 24 24" style="width:18px;height:18px;display:block;flex:none" aria-hidden="true" ${line ? 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"' : 'fill="currentColor"'}>${body}</svg>`
  const SNOW_D = (() => {
    const f = v => v.toFixed(2); let p = ''
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3 - Math.PI / 2, bx = 12 + Math.cos(a) * 6.3, by = 12 + Math.sin(a) * 6.3
      p += `M12 12L${f(12 + Math.cos(a) * 10)} ${f(12 + Math.sin(a) * 10)}`
      for (const d of [-.8, .8]) p += `M${f(bx)} ${f(by)}L${f(bx + Math.cos(a + d) * 3)} ${f(by + Math.sin(a + d) * 3)}`
    }
    return p
  })()
  const FX_ICON = {
    mist: FXI('<path d="M12 2.8C9.2 7.2 6 10.5 6 14.6a6 6 0 0 0 12 0C18 10.5 14.8 7.2 12 2.8Z"/>'),
    petal: FXI('<path d="M11.4 10.6C10 6.6 6 3.6 3.6 4.6C1.8 5.4 2.6 9.4 6.8 11.3C3.6 12.6 3.4 16.6 5.6 17.9C7.8 19.1 10.4 16.5 11.4 13.5Z"/>' +
      '<path d="M12.6 10.6C14 6.6 18 3.6 20.4 4.6C22.2 5.4 21.4 9.4 17.2 11.3C20.4 12.6 20.6 16.6 18.4 17.9C16.2 19.1 13.6 16.5 12.6 13.5Z"/>' +
      '<path d="M12 8v11M11.5 7.6 9.6 4.4M12.5 7.6l1.9-3.2" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>'),
    snow: FXI(`<path d="${SNOW_D}"/>`, 1),
    halo: FXI('<path d="M9 17.5h6M10 21h4M12 2.5a6.5 6.5 0 0 0-4 11.6c.7.6 1 1.4 1 2.2v1.2h6v-1.2c0-.8.3-1.6 1-2.2a6.5 6.5 0 0 0-4-11.6Z"/>', 1),
  }
  const FX_ORDER = ['mist', 'petal', 'snow', 'halo']
  const BF_REQ = 'PNG透明底｜居中对称｜俯视展翅、头朝上｜宽240~600px，高≤宽1.3倍'
  // 侧边栏那一行的小字
  function fxHead() {
    const v = side && $('[data-fxv]', side); if (!v) return
    const s = SF(), md = fxMode()
    if (!s.img && md === 'mist') { v.textContent = '未上传图片 · 毛玻璃'; return }
    v.textContent = (s.img ? '背景图' : '毛玻璃') + ' · ' + fxName(md) + (s.drops ? '' : '（静止）')
  }
  // 风向、光源共用的两个按钮
  const pairRow = (pre, cur) => `<div class="btns">${[['l', '偏左'], ['r', '偏右']].map(([k, zh]) => `<button type="button" data-fxa="${pre}-${k}"${k === cur ? ' class="pri"' : ''}>${zh}</button>`).join('')}</div>`
  function fxLeftPaint() {
    const l = $('[data-fl]', fxEl()); if (!l) return
    const s = SF(), has = !!s.img, md = fxMode(), fxOn = has || md !== 'mist'
    const wind = s.wind === 'r' ? 'r' : 'l', light = s.light === 'r' ? 'r' : 'l'
    l.innerHTML = `<div class="btns"><button type="button" class="pri" data-fxa="up"><i class="fa-solid fa-upload"></i>${has ? '更换' : '上传'}</button>${has ? '<button type="button" data-fxa="clr">移除</button>' : ''}</div>
      ${swLine('动画', 'data-fxd', fxOn && !!s.drops, !fxOn)}
      ${swLine('擦玻璃', 'data-fxw', has && !!s.wipeOn, !has)}
      <div class="cap">特效</div>
      <div class="tsf-fx">${FX_ORDER.map(k => `<button type="button" data-fxa="m-${k}"${k === md ? ' class="on"' : ''}>${FX_ICON[k]}<span>${fxName(k)}</span></button>`).join('')}</div>
      ${!has && md === 'mist' ? '<div class="note">水汽要先上传图片才有效果</div>' : ''}
      ${md === 'petal' || md === 'snow' ? `<div class="cap">风向</div>${pairRow('w', wind)}` : ''}
      ${md === 'halo' ? `<div class="cap">光源</div>${pairRow('l', light)}` : ''}
      ${md === 'petal' ? `<div class="cap">蝴蝶</div>
        <div class="btns"><button type="button" data-fxa="bf-up"><i class="fa-solid fa-upload"></i>${s.bfly ? '更换' : '导入'}</button>${s.bfly ? '<button type="button" data-fxa="bf-clr">默认</button>' : ''}</div>
        <div class="note">${BF_REQ}</div>` : ''}`
  }
  // 刷新：侧边栏那一行的小字；编辑页开着时刷新左栏，full 为真时整页重画（换特效、换图片）
  function fxPaintBox(full) {
    fxHead()
    if (!(drawSt && drawSt.fx && fxPopOn())) return
    if (full) fxEdit(true); else fxLeftPaint()
  }
  function fxAct(k) {
    if (k.startsWith('m-')) { const md = k.slice(2); if (md === fxMode()) return; SF().fx = md; save(); fxResetRain(); return fxPaintBox(true) }
    // 风向：正在落的雪和花瓣马上跟着转向；光源：光束和光圈马上换方向
    if (k.startsWith('w-')) { SF().wind = k.slice(2); save(); return fxPaintBox() }
    if (k.startsWith('l-')) { SF().light = k.slice(2); save(); fxPaintBox(); return fxSync() }
    if (k === 'up') { const f = $('[data-fxf]', fxEl()); if (f) { f.value = ''; f.click() } return }
    if (k === 'clr') { const s = SF(), old = s.img; delete s.img; delete s.wipe; save(); delImg(old); fxBake(); if (drawSt) drawSt.strokes = []; return fxPaintBox(true) }
    if (k === 'bf-up') { const f = $('[data-fxbf]', fxEl()); if (f) { f.value = ''; f.click() } return }
    if (k === 'bf-clr') { const s = SF(), old = s.bfly; delete s.bfly; save(); delImg(old); fxPaintBox(); toast('已换回默认蝴蝶', 'success') }
  }
  // 导入蝴蝶时褪一点色：降低饱和度和对比度，再把暗的地方提亮；透明的地方不动
  const BF_FADE = .1
  function fadeCv(cv, f) {
    const g = cv.getContext('2d'); let img
    try { img = g.getImageData(0, 0, cv.width, cv.height) } catch (e) { return }
    const d = img.data, sat = f * .4, con = 1 - f * .3, lift = f * .6
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3]) continue
      const y = .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2]
      for (let j = 0; j < 3; j++) { let c = d[i + j]; c += (y - c) * sat; c = 128 + (c - 128) * con; d[i + j] = c + (255 - c) * lift }
    }
    g.putImageData(img, 0, 0)
  }
  // 导入蝴蝶：缩小到宽 600px、高 800px 以内，褪色，存成 PNG 保留透明背景
  async function bfImport(url) {
    const im = await loadImg(url)
    if (!im || !im.naturalWidth) return toast('图片读不出来，换一张试试', 'warning')
    if (im.naturalWidth < 240) toast('图片宽度不到 240px，放大后可能有点模糊', 'warning')
    const k = Math.min(1, 600 / im.naturalWidth, 800 / im.naturalHeight), cv = mkc(im.naturalWidth * k, im.naturalHeight * k)
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'
    g.drawImage(im, 0, 0, cv.width, cv.height)
    fadeCv(cv, BF_FADE)
    const blob = await new Promise(r => { try { cv.toBlob(r, 'image/png') } catch (e) { r(null) } })
    let path = blob ? await upload(blob, 'png') : ''
    if (!path) { path = cv.toDataURL('image/png'); toast('没能存进酒馆的图片文件夹，暂时存进设置里', 'warning') }
    const s = SF(), old = s.bfly
    s.bfly = path; save()
    if (old && old !== path) delImg(old)
    fxPaintBox(); toast('蝴蝶已更新，下一只飞来的就是它', 'success')
  }
  function fxRange(r) {
    const k = r.dataset.fxr; SF()[k] = +r.value
    const b = r.parentElement.querySelector('b'); if (b) b.textContent = r.value + (k === 'blur' || k === 'brush' ? 'px' : '%')
    if (k === 'shade') { fxShade(); drawSoon() }
    else if (k === 'blur' || k === 'bright') { fxBakeSoon(); drawRebake() }
    save()
  }
  // 开关和上传
  function fxChange(t) {
    if (t.matches('[data-fxd]')) { SF().drops = !!t.checked; save(); fxHead(); return fxSync() }
    if (t.matches('[data-fxw]')) { SF().wipeOn = !!t.checked; save(); return fxResetRain() }
    const rd = fn => { if (t.files && t.files[0]) { const r = new FileReader(); r.onload = () => fn(r.result); r.readAsDataURL(t.files[0]) } }
    if (t.matches('[data-fxf]')) return rd(cropStart)
    if (t.matches('[data-fxbf]')) return rd(bfImport)
  }

  // ---------- 13.6 编辑侧边栏美化：左栏是开关和特效，右栏是侧边栏模拟图（在上面擦玻璃），下面是拖动条和按钮 ----------
  // keep 为真时保留还没保存的擦痕（换特效、换日夜预览时用）
  async function fxEdit(keep) {
    if (cbSt) { clearTimeout(cbSt.t); save(); cbSt = null }
    if (dim) dim.classList.remove('cb')
    const s = SF(), has = !!s.img, md = fxMode()
    // 飞雪和落花才有互动位置：飞雪是哈气出现的地方，落花是蝴蝶停留的地方
    const act = has && (md === 'snow' || md === 'petal')
    const old = keep && drawSt && drawSt.fx ? drawSt.strokes : null
    crop = null; pts.clear()
    const d = drawSt = { fx: true, pid: null, cur: null, erase: false, pick: false, md, act,
      strokes: old || (Array.isArray(s.wipe) ? s.wipe : []).map(x => ({ w: x.w, p: (x.p || []).slice(), e: x.e ? 1 : 0 })) }
    const dis = has ? '' : ' disabled', el = fxEl()
    el.innerHTML = hd('编辑侧边栏美化', { l: '<button type="button" class="ib dn" data-fxa="dn"></button>' }) + `
      <div class="tsf-g"><div class="tsf-l" data-fl></div>
        <div class="tsf-r">${has ? '<div class="tsx-ed tsx-draw"><canvas></canvas></div>'
          : '<div class="tsx-ed tsf-up" data-fxa="up"><div><i class="fa-solid fa-image"></i>点这里上传图片<br>上传后可以在这里擦玻璃</div></div>'}</div></div>
      <div class="tsx-ctl">
        <div class="note c">${has ? (act ? '在右边的图上擦拭玻璃，虚线圈是互动位置' : '在右边的图上擦拭玻璃') : '还没有图片，擦玻璃相关的功能用不了'}</div>
        <div class="tsx-grid${has ? '' : ' dis'}">
          ${rngPop('笔刷', 'brush', 6, 40, 1, 'px', +s.brush)}${rngPop('模糊', 'blur', 0, 30, 1, 'px', +s.blur)}
          ${rngPop('亮度', 'bright', 30, 150, 5, '%', +s.bright)}${rngPop('遮罩', 'shade', 0, 80, 5, '%', +s.shade)}</div>
        ${act ? '<div class="btns"><button type="button" data-fxa="dbreath"><i class="fa-solid fa-location-crosshairs"></i>设置互动位置</button></div>' : ''}
        <div class="btns"><button type="button" data-fxa="dundo"${dis}><i class="fa-solid fa-rotate-left"></i>撤销</button><button type="button" data-fxa="derase"${dis}><i class="fa-solid fa-eraser"></i>橡皮擦</button>
          <button type="button" data-fxa="dclr"${dis}>清空</button><button type="button" class="pri" data-fxa="dok">完成</button></div></div>
      <input type="file" accept="image/*" data-fxf hidden><input type="file" accept="image/png,image/webp,image/*" data-fxbf hidden>`
    fxLeftPaint()
    const dn = $('.hd .dn', el); dnPaint(dn, nightNow()); dn.title = nightNow() ? '正在看夜晚的效果，点击看白天' : '正在看白天的效果，点击看夜晚'
    lyOpen(el, fxBack)
    const z = fxEdFit()
    if (!has) return
    const box = $('.tsx-ed', el), cv = $('canvas', box)
    const im = await loadImg(s.img)
    if (drawSt !== d || !box.isConnected) return
    if (!im) return toast('图片读不出来', 'warning')
    const ew = z.w, eh = z.h, dpr = Math.min(2, W.devicePixelRatio || 1), n = nightNow()
    cv.width = Math.round(ew * dpr); cv.height = Math.round(eh * dpr)
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const tmp = mkc(cv.width, cv.height), tg = tmp.getContext('2d'); tg.setTransform(dpr, 0, 0, dpr, 0, 0)
    // 擦痕遮罩：擦玻璃画上去，橡皮擦抹掉
    const mask = mkc(cv.width, cv.height), mgc = mask.getContext('2d'); mgc.setTransform(dpr, 0, 0, dpr, 0, 0)
    const br = s.bright / 100, ss = Math.max(.6, ew / z.sb.w)
    // 雾：白色雾气；水汽和落花加水珠，按实际侧边栏的比例
    const fog = mkc(cv.width, cv.height), fg = fog.getContext('2d'); fg.setTransform(dpr, 0, 0, dpr, 0, 0)
    fg.fillStyle = 'rgba(255,255,255,.3)'; fg.fillRect(0, 0, ew, eh)
    if (md === 'mist' || md === 'petal') { const cnt = Math.min(1800, Math.round(ew * eh / 50)); for (let i = 0; i < cnt; i++) bead(fg, R() * ew, R() * eh, beadR() * ss) }
    // 飞雪：中等厚度的冰霜；雪花和花瓣按远中近各撒几片
    const ice = md === 'snow' ? frostAt(Math.round(ew), Math.round(eh), n, ss, .7) : null
    const deco = mkc(cv.width, cv.height), dc = deco.getContext('2d'); dc.setTransform(dpr, 0, 0, dpr, 0, 0)
    scatter(dc, ew, eh, ss, n, md)
    Object.assign(d, { box, cv, g, tmp, tg, mask, mgc, ew, eh, fog, im, ice, deco, sbw: z.sb.w,
      sharp: blurImg(im, cv.width, cv.height, 0, br), blur: blurImg(im, cv.width, cv.height, +s.blur * cv.width / z.sb.w, br) })
    drawRender()
  }
  // 右栏模拟图：按侧边栏的比例，宽度占满右栏；太高时按屏幕剩下的高度缩小。左栏和它一样高，放不下就滚动
  function fxEdFit() {
    const el = fxEl(), ed = $('.tsx-ed', el), r = $('.tsf-r', el), l = $('.tsf-l', el), ctl = $('.tsx-ctl', el), h0 = $('.hd', el)
    const sb = sideBox(), ar = sb.h / sb.w, cs = W.getComputedStyle(el)
    const pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0, gap = parseFloat(cs.rowGap) || 10
    const vh = W.visualViewport ? W.visualViewport.height : W.innerHeight
    let w = Math.max(120, r.clientWidth), h = w * ar
    const maxH = vh - 20 - pt - pb - h0.offsetHeight - ctl.offsetHeight - gap * 3
    if (h > maxH) { h = Math.max(180, maxH); w = h / ar }
    w = Math.round(w); h = Math.round(h)
    ed.style.width = w + 'px'; ed.style.height = h + 'px'; l.style.maxHeight = h + 'px'
    return { w, h, sb }
  }
  // 日月：预览另一种日夜的效果（不改设置，关掉页面后恢复）
  function fxFlip() {
    spinOnce()
    morph(() => { const m = nightNow() ? 'day' : 'night'; fxPv = true; palPreview = { data: schCur(), m }; edMode(m); applyPal(); fxEdit(true) })
  }
  function drawRender() {
    const d = drawSt; if (!d || !d.g) return
    const { g, tg, ew, eh } = d
    g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, ew, eh)
    g.drawImage(d.sharp, 0, 0, ew, eh)
    tg.globalCompositeOperation = 'source-over'; tg.globalAlpha = 1; tg.clearRect(0, 0, ew, eh)
    tg.drawImage(d.blur, 0, 0, ew, eh); tg.drawImage(d.fog, 0, 0, ew, eh)
    if (d.ice) tg.drawImage(d.ice, 0, 0, ew, eh)
    d.mgc.save(); d.mgc.setTransform(1, 0, 0, 1, 0, 0); d.mgc.clearRect(0, 0, d.cv.width, d.cv.height); d.mgc.restore()
    strokePaths(d.mgc, d.strokes, { x: 0, y: 0, w: ew, h: eh }, true)
    tg.globalCompositeOperation = 'destination-out'; tg.drawImage(d.mask, 0, 0, ew, eh); tg.globalCompositeOperation = 'source-over'
    g.drawImage(d.tmp, 0, 0, ew, eh); g.drawImage(d.deco, 0, 0, ew, eh)
    // 遮罩：和侧边栏上看到的一样
    const n = nightNow(), sh = Math.min(.8, Math.max(0, +SF().shade / 100)), a = n ? Math.min(.9, sh * 1.3) : sh
    if (a > 0) { g.fillStyle = n ? `rgba(0,0,0,${a.toFixed(2)})` : `rgba(255,255,255,${a.toFixed(2)})`; g.fillRect(0, 0, ew, eh) }
    // 互动位置：虚线圈
    if (d.act) {
      const b = SF().breath || { x: .5, y: .62 }, x = b.x * ew, y = b.y * eh
      g.save(); g.lineWidth = 1.5; g.setLineDash([3, 3])
      g.strokeStyle = 'rgba(0,0,0,.5)'; g.beginPath(); g.arc(x, y, 11, 0, 7); g.stroke()
      g.lineDashOffset = 3; g.strokeStyle = 'rgba(255,255,255,.95)'; g.beginPath(); g.arc(x, y, 11, 0, 7); g.stroke()
      g.setLineDash([]); g.fillStyle = 'rgba(255,255,255,.95)'; g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill()
      g.restore()
    }
  }
  const drawSoon = () => { if (drawRaf) return; drawRaf = W.requestAnimationFrame(() => { drawRaf = 0; drawRender() }) }
  // 调模糊和亮度时，模拟图跟着变
  function drawRebake() {
    clearTimeout(rbT)
    rbT = setTimeout(() => {
      const d = drawSt; if (!d || !d.im) return
      const s = SF(), br = s.bright / 100
      d.sharp = blurImg(d.im, d.cv.width, d.cv.height, 0, br)
      d.blur = blurImg(d.im, d.cv.width, d.cv.height, +s.blur * d.cv.width / d.sbw, br)
      drawRender()
    }, 150)
  }
  function addPt(e) {
    const d = drawSt, r = d.box.getBoundingClientRect()
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    const p = d.cur.p, n = p.length
    if (n && Math.hypot(x - p[n - 2], (y - p[n - 1]) * r.height / r.width) < .004) return
    p.push(x, y); drawSoon()
  }
  // 保存擦痕：点「完成」或右上角的 ×；擦痕没变时直接关掉，不提示
  function drawOk() {
    const d = drawSt; if (!d) return
    const list = d.strokes.filter(x => x.p.length >= 2).map(x => Object.assign({ w: +x.w.toFixed(4), p: x.p.map(v => +v.toFixed(4)) }, x.e ? { e: 1 } : {}))
    const s = SF(), before = JSON.stringify(s.wipe || [])
    if (list.length) s.wipe = list; else delete s.wipe
    const changed = before !== JSON.stringify(s.wipe || [])
    save(); fxClose()
    if (changed) { fxResetRain(); toast(list.length ? '已保存擦痕' : '已清除擦痕', 'success') }
  }

  // ---------- 13.7 页面里的按钮和手势 ----------
  function fxPopClick(e) {
    const a = e.target.closest && e.target.closest('[data-fxa]'); if (!a) return
    const k = a.dataset.fxa
    // 裁剪图片：取消时回到编辑侧边栏美化
    if (k === 'cancel') { crop = null; pts.clear(); return void fxEdit() }
    if (k === 'ok') return void cropOk()
    if (k === 'dn') return fxFlip()
    if (k === 'dok') return drawOk()
    if (/^d(undo|erase|breath|clr)$/.test(k)) {
      if (!drawSt || !drawSt.g) return
      if (k === 'dundo') { drawSt.strokes.pop(); return drawRender() }
      if (k === 'derase') { drawSt.erase = !drawSt.erase; a.classList.toggle('pri', drawSt.erase); return }
      // 设置互动位置：点一下按钮，再点一下图片
      if (k === 'dbreath') { drawSt.pick = !drawSt.pick; a.classList.toggle('pri', drawSt.pick); if (drawSt.pick) toast('点一下图片，设置互动位置', 'info'); return }
      drawSt.strokes = []; return drawRender()
    }
    fxAct(k)
  }
  function fxDown(e) {
    const db = e.target.closest('.tsx-draw')
    if (db && drawSt && drawSt.g) {
      e.preventDefault(); e.stopPropagation()
      if (drawSt.pick) {
        const r = db.getBoundingClientRect()
        const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
        SF().breath = { x: +x.toFixed(3), y: +y.toFixed(3) }; save()
        drawSt.pick = false
        const b = $('[data-fxa="dbreath"]', fxEl()); if (b) b.classList.remove('pri')
        drawRender(); return toast('已设置互动位置', 'success')
      }
      if (drawSt.pid != null) return   // 只认第一根手指
      try { db.setPointerCapture(e.pointerId) } catch (er) {}
      drawSt.pid = e.pointerId
      drawSt.cur = { w: +SF().brush / drawSt.sbw, p: [], e: drawSt.erase ? 1 : 0 }; drawSt.strokes.push(drawSt.cur)
      return addPt(e)
    }
    // 裁剪图片、调整背景、裁剪头像：拖动和双指缩放
    const box = e.target.closest('.tsx-crop'); if (!box || !crop || !crop.img) return
    e.preventDefault(); e.stopPropagation()
    try { box.setPointerCapture(e.pointerId) } catch (er) {}
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); gesture()
  }
  function fxMove(e) {
    if (drawSt && drawSt.pid === e.pointerId) { e.preventDefault(); return addPt(e) }
    if (!crop || !crop.img || !pts.has(e.pointerId)) return
    e.preventDefault()
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const c = crop, g = c.g; if (!g) return
    const p = [...pts.values()]
    if (g.pinch && p.length >= 2) {
      const r = c.box.getBoundingClientRect()
      const dd = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), mx = (p[0].x + p[1].x) / 2 - r.left, my = (p[0].y + p[1].y) / 2 - r.top
      const s0 = c.base * g.z, ix = (g.mx - g.x) / s0, iy = (g.my - g.y) / s0
      c.z = Math.min(5, Math.max(1, g.z * dd / g.d)); const s1 = c.base * c.z
      c.x = mx - ix * s1; c.y = my - iy * s1
    } else if (!g.pinch) { c.x = g.ox + e.clientX - g.sx; c.y = g.oy + e.clientY - g.sy }
    cropDraw()
  }
  function fxUp(e) {
    if (drawSt && drawSt.pid === e.pointerId) { drawSt.pid = null; drawSt.cur = null; return }
    if (pts.has(e.pointerId)) { pts.delete(e.pointerId); gesture() }
  }
  // 电脑上用滚轮缩放
  function fxWheel(e) {
    const box = e.target.closest('.tsx-crop'); if (!box || !crop || !crop.img) return
    e.preventDefault()
    const c = crop, r = box.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top
    const s0 = c.base * c.z, ix = (mx - c.x) / s0, iy = (my - c.y) / s0
    c.z = Math.min(5, Math.max(1, c.z * Math.exp(-e.deltaY * .0015))); const s1 = c.base * c.z
    c.x = mx - ix * s1; c.y = my - iy * s1; cropDraw()
  }
  function fxOff() {
    fxTok++; clearTimeout(fxBakeT); clearTimeout(rbT)
    if (drawRaf) { W.cancelAnimationFrame(drawRaf); drawRaf = 0 }
    if (rain) { try { rain.destroy() } catch (e) {} rain = null }
    if (fxSrc) revoke(fxSrc.url); fxSrc = null
    if (cbSt) { clearTimeout(cbSt.t); save(); cbSt = null }
    crop = null; drawSt = null; fxPv = false; pts.clear()
  }

  // ==================== 14. 侧边栏的点击和开关 ====================
  // ---------- 14.1 点哪一行打开什么：后面各章往 OPEN 里登记；没登记的打开酒馆原来的面板 ----------
  const OPEN = {}
  function onClick(e) {
    const t = e.target
    if (t.closest('.ts-sw') || t.closest('input')) return
    if (t.closest('[data-fxe]')) return void fxEdit().catch(errs)
    const fold = t.closest('[data-fold]') || t.closest('.ts-head[data-nop]')
    if (fold) {
      const it = fold.closest('.ts-item'), ex = it && it.querySelector('[data-ex]'); if (!ex) return
      const v = !it.classList.contains('op'); it.classList.toggle('op', v)
      if (v) openMem[ex.dataset.ex] = 1; else delete openMem[ex.dataset.ex]
      return
    }
    const h = t.closest('[data-act],[data-open],[data-x]'); if (!h) return
    const a = h.dataset.act
    if (a === 'dn') return flipNight()
    if (a === 'eye') return flipEye()
    if (a === 'hand') return flipHand()
    if (a === 'clearcache') return void clearCache().catch(errs)
    const k = h.dataset.open
    if (k && OPEN[k]) return void safe(OPEN[k])()
    const box = k ? boxes[k] : (h.dataset.x != null ? extras[+h.dataset.x] : null)
    if (box) clickOf(box).click()
  }

  // ---------- 14.2 开关 ----------
  function onInput(e) {
    const t = e.target
    if (e.type !== 'change') return
    const a = t.dataset.act, s = S()
    // 背景开关：打开时用角色卡图片做聊天背景，并弹出调整页面
    if (a === 'cardbg') {
      const ch = charVal(); if (!ch || ch.group) return
      s.cardBg = Object.assign({}, s.cardBg)
      if (t.checked) s.cardBg[ch.key] = true; else delete s.cardBg[ch.key]
      save(); applyCardBg()
      if (t.checked) setTimeout(() => cbOpen(ch.key), 60)
      return
    }
    if (['nobtn', 'nonav', 'navoff'].includes(a)) { s[a] = t.checked; save(); applyFlags(); return layoutLater() }
    if (a === 'auto') { s.autoRecent = t.checked; return save() }
    // 三个锁定（见 9.4）：打开「锁定聊天记录配置」时，先把当前聊天的设置记下来
    if (['lockApi', 'lockPre', 'lockChat'].includes(a)) { s[a] = t.checked; save(); if (a === 'lockChat' && t.checked) lcSoon(); return }
    // 美化加载页：保存后自动写入或删掉自定义 CSS 里的那一段
    if (a === 'ldfx') { s.ldfx = t.checked; save(); toast(t.checked ? '已打开，刷新页面后能看到新的加载页' : '已关闭，加载页恢复原样', 'info') }
  }

  // ==================== 15. 回顶 / 回底，以及屏幕高度、输入框位置 ====================
  let navRaf = 0, inRo = null, navMo = null
  function scroller() {
    for (const el of [$('#chat'), $('#sheld'), D.scrollingElement]) if (el && el.scrollHeight - el.clientHeight > 4) return el
    return $('#chat')
  }
  function layoutTick() {
    navRaf = 0
    if (typingInSend()) return afterTyping(layoutLater)
    const vv = W.visualViewport
    setVar('--ts-vh', Math.round(vv ? vv.height : W.innerHeight) + 'px')
    const f = $('#send_form') || $('#form_sheld')
    let inTop = 0
    if (f) { const r = f.getBoundingClientRect(); if (r.height) { inTop = r.top; setVar('--ts-in-h', Math.max(0, Math.round(W.innerHeight - r.top)) + 'px') } }
    if (!navU || !navD) return
    if (inTop > 0) { const v = Math.round(inTop - 40) + 'px'; if (navD.style.top !== v) { navD.style.setProperty('top', v, 'important'); navD.style.setProperty('bottom', 'auto', 'important') } }
    // 「隐藏回顶回底按钮」只是看不见，照样能点；「关闭回顶回底」、侧边栏或页面开着时整个不显示（见 2.5）
    const sc = scroller(), top = sc ? sc.scrollTop : 0, rest = sc ? sc.scrollHeight - sc.clientHeight - top : 0
    navU.classList.toggle('on', !!sc && top > 40)
    navD.classList.toggle('on', !!sc && rest > 40)
  }
  const layoutLater = () => { if (!navRaf) navRaf = W.requestAnimationFrame(layoutTick) }
  // 只在滚动、窗口变化、输入框变高、聊天内容变化时重新计算
  function bindNav() {
    D.addEventListener('scroll', layoutLater, true)
    W.addEventListener('resize', layoutLater)
    if (W.visualViewport) W.visualViewport.addEventListener('resize', layoutLater)
    const f = $('#send_form') || $('#form_sheld')
    if (f && W.ResizeObserver) { inRo = new W.ResizeObserver(layoutLater); inRo.observe(f) }
    const ch = $('#chat'); if (ch) { navMo = new W.MutationObserver(layoutLater); navMo.observe(ch, { childList: true }) }
    layoutTick()
  }
  function unbindNav() {
    D.removeEventListener('scroll', layoutLater, true)
    W.removeEventListener('resize', layoutLater)
    if (W.visualViewport) W.visualViewport.removeEventListener('resize', layoutLater)
    if (inRo) { inRo.disconnect(); inRo = null }
    if (navMo) { navMo.disconnect(); navMo = null }
    if (navRaf) W.cancelAnimationFrame(navRaf); navRaf = 0
  }
  function onNav(e) {
    const b = e.target.closest('[data-nav]'); if (!b) return
    const sc = scroller(); if (sc) sc.scrollTo({ top: b.dataset.nav === 'up' ? 0 : sc.scrollHeight, behavior: 'smooth' })
  }

  // ==================== 16. 加载页：写进「用户设置 → 自定义 CSS」的最开头，刷新时比脚本先生效 ====================
  // ---------- 16.1 准备 ----------
  const LD_A = '/* 侧边栏加载页 开始 */', LD_B = '/* 侧边栏加载页 结束 */'
  const LD_SEL = ':is(#preloader,#loader)'
  // 标题字体：从网上加载，加载不出来时退回普通衬线字体。@import 必须在整个 CSS 的第一行才生效
  const LD_FONT = '@import url("https://fonts.googleapis.com/css2?family=Abril+Fatface&display=swap");'
  let ldT = 0, ldTok = 0, ldTold = false
  const cssUrl = u => 'url("' + String(u).replace(/[\r\n]/g, '').replace(/["\\]/g, '\\$&') + '")'
  const ldOn = () => S().ldfx !== false
  // 以前的版本会存一张合成图：删掉
  async function ldClean() {
    const f = SF(); if (!f.ldImg) return
    const old = f.ldImg; delete f.ldImg; delete f.ldKey
    const c = ctx(); if (c && c.saveSettingsDebounced) c.saveSettingsDebounced()
    await delImg(old)
  }

  // ---------- 16.2 拼出加载页的样式（颜色直接写成色号，因为加载时脚本还没运行） ----------
  // 从上到下：「Silly Tavern」标题、上次打开的角色的方形头像、日月旋转图标
  // 三样都画在加载页自己身上：日月是背景图层，标题是 ::before，头像是 ::after。不依赖加载页里面有什么，也不用 :has
  async function ldCss() {
    await ldClean()
    const n = isNight(), sc = schCur(), c = n ? sc.night : sc.day, B = c.bg, F = c.font
    const pp = popOf(), pa = Math.max(1 - pp.t / 100, .3)
    const base = rgba(n ? mix(B, '#FFFFFF', .14) : B, pa.toFixed(2))
    // 日月图标：当前的转半圈后淡出，另一个淡入接着转半圈，一直循环
    const inner = s => s.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
    const [i1, i2] = n ? [MOON, SUN] : [SUN, MOON]
    const kA = '@keyframes a{0%{opacity:1;transform:rotate(0)}42%{opacity:1;transform:rotate(180deg)}50%{opacity:0;transform:rotate(200deg)}50.1%,92%{opacity:0;transform:rotate(-20deg)}100%{opacity:1;transform:rotate(0)}}'
    const kB = '@keyframes b{0%,42%{opacity:0;transform:rotate(-20deg)}50%{opacity:1;transform:rotate(0)}92%{opacity:1;transform:rotate(180deg)}100%{opacity:0;transform:rotate(200deg)}}'
    const svg = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style>' + kA + kB +
      'g.a,g.b{transform-box:view-box;transform-origin:12px 12px;animation:a 4s ease-in-out infinite}g.b{animation-name:b;opacity:0}</style>' +
      `<g class="a">${inner(i1)}</g><g class="b">${inner(i2)}</g></svg>`).replace(/currentColor/g, F)
    const icon = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")'
    // 头像：上次打开的角色，优先用编辑页裁的方形图；现在停在首页或开着群聊时，用记下的那一个
    const ch = charVal(), s0 = S()
    if (ch && !ch.group && ch.key && s0.ldChar !== ch.key) { s0.ldChar = ch.key; const c0 = ctx(); if (c0 && c0.saveSettingsDebounced) c0.saveSettingsDebounced() }
    const lk = s0.ldChar, av = lk ? (sqImg('char', lk) || '/thumbnail?type=avatar&file=' + encodeURIComponent(lk)) : ''
    // 银色渐变：夜间浅银，日间深银；中间一道暗线像金属反光
    const silver = n
      ? 'linear-gradient(180deg,#FFFFFF 0%,#E4E6EA 36%,#A3A8B0 52%,#EEF0F2 68%,#BFC3C9 100%)'
      : 'linear-gradient(180deg,#8C9199 0%,#50545B 36%,#24272C 52%,#62666E 68%,#3A3D43 100%)'
    const X = `html body ${LD_SEL}`
    // 位置：标题、头像、日月的上下位置分别在各行的 margin-top 和 calc 里调
    return [
      LD_FONT,
      '/* 加载页 v3：标题、头像、日月都画在加载页自己身上 */',
      `${X}{position:fixed!important;top:0!important;left:0!important;right:auto!important;bottom:auto!important;width:100vw!important;height:100vh!important;height:100dvh!important;` +
        `margin:0!important;z-index:2147483000!important;overflow:hidden!important;transform:none!important;` +
        `background:${icon} center calc(50% + 62px)/44px 44px no-repeat,${base}!important;` +
        `backdrop-filter:blur(${pp.b}px)!important;-webkit-backdrop-filter:blur(${pp.b}px)!important}`,
      `${X}>*{opacity:0!important}`,
      `${X}::before{content:'Silly Tavern';position:absolute;left:0;right:0;top:50%;margin-top:-156px;text-align:center;font:400 44px/1.2 "Abril Fatface",Georgia,"Times New Roman",serif;letter-spacing:.02em;` +
        `background:${silver};-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;z-index:2;pointer-events:none}`,
      av ? `${X}::after{content:'';position:absolute;left:50%;top:50%;width:96px;height:96px;margin:-84px 0 0 -48px;border-radius:50%;` +
        `background:${cssUrl(av)} center/cover no-repeat,${n ? '#2A2A2A' : '#DDDDDD'};box-shadow:0 6px 20px rgba(0,0,0,.25);z-index:2;pointer-events:none}` : `${X}::after{content:none}`,
      // 加载时 #preloader 和 #loader 可能同时在：只让前面的画，免得叠两层
      'html body #preloader ~ #loader{background:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
      'html body #preloader ~ #loader::before,html body #preloader ~ #loader::after{content:none!important}',
    ].join('\n')
  }

  // ---------- 16.3 写进自定义 CSS：只改开始和结束两行之间，你自己写的不动；这一段固定放在最开头 ----------
  // 返回 busy：你正在编辑自定义 CSS，等一会儿再写；done：写进去了；没有返回值：不用改
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&')
  function ldWrite(css) {
    const c = ctx(); if (!c) return
    const pu = c.powerUserSettings || {}, ta = $('#customCSS')
    if ((ta && D.activeElement === ta) || typingInSend()) return 'busy'
    const cur = String((ta ? ta.value : pu.custom_css) || '')
    const src = '\\n*' + reEsc(LD_A) + '[\\s\\S]*?' + reEsc(LD_B) + '\\n?'
    const all = cur.match(new RegExp(src, 'g')) || []
    if (!css && !all.length) return
    const blk = css ? LD_A + '\n' + css + '\n' + LD_B + '\n' : ''
    const rest = cur.replace(new RegExp(src, 'g'), '').replace(/^\s+/, '')
    const next = css ? blk + (rest ? '\n' + rest : '') : rest
    if (next === cur) return
    if (ta) { ta.value = next; trig(ta, 'input') }
    pu.custom_css = next
    if (c.saveSettingsDebounced) c.saveSettingsDebounced()
    return 'done'
  }
  // 设置有变化时，等 0.8 秒再写，不弹提示；换美化时美化文件里存的旧加载页会被带回来，这里会再换成新的
  function ldSoon(wt) {
    clearTimeout(ldT)
    ldT = setTimeout(async () => {
      if (!live) return
      const my = ++ldTok
      try {
        const css = ldOn() ? await ldCss() : ''
        if (my !== ldTok || !live) return
        if (ldWrite(css) === 'busy') ldSoon(1500)
      } catch (e) { console.warn('[侧边栏] 加载页没写进去', e); toast('加载页没写进去：' + why(e), 'warning', { timeOut: 8000 }) }
    }, wt || 800)
  }

  // ---------- 17.1 列表页：从顶端推下来，盖在侧边栏上面；角色和用户的编辑页在列表右边那一半，点标题的切换开关左右滑动 ----------
  // PG：每个列表页。title 标题；bar() 搜索栏；list() 列表；click(t) 点击；cur() 当前正在用的 id；sig() 列表内容的指纹（变了就重画）
  // 可选：menu 加号的选项；tagbar() 搜索栏下方的标签栏；down(e) 按下；ptr(e) 手指移动、松开、取消；tmove(e) 手指移动（能拦住滚动）；
  //       ctx(e) 右键；input(t, e) 输入；grid() 大图；fold 有分类
  // pgMode：fold 分类页、all 全部、f:分类 id 某个分类里面；pgTF 正在筛选的标签，pgTO 展开标签开没开，pgTM 标签管理开没开
  const PG = {}
  let pgK = '', pgQ = '', pgMulti = false, pgSig = '', pgWT = 0, pgV = 0, pgMode = 'all', pgTO = false, pgTM = false
  const pgSel = new Set(), pgTF = new Set()
  // 列表和编辑页合在一页的：标题换成切换开关，左边列表、右边编辑
  const PG_SEG = { char: ['角色列表', '编辑角色'], user: ['用户列表', '编辑用户'] }
  const pgDir = () => ((S().pgSort || {})[pgK] === -1 ? -1 : 1)
  // 编辑页那一半（.tsp-ed）里的点击和输入交给编辑页处理（17.7），其余交给列表
  const pgEl = () => layer('tsp', '', el => {
    el.addEventListener('click', e => {
      const t = e.target
      if (t.closest('[data-seg]')) return void safe(pgSeg)()
      if (t.closest('.tsp-ed')) return peClick(e)
      const P = PG[pgK]; if (P) safe(P.click)(t, e)
    })
    for (const ty of ['input', 'change']) el.addEventListener(ty, e => { if (e.target.closest('.tsp-ed')) peInput(e); else pgInput(e) })
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches && e.target.matches('.tsp-ed [data-tagn]')) { e.preventDefault(); peTagAdd() } })
    const inEd = e => !!(e.target.closest && e.target.closest('.tsp-ed'))
    el.addEventListener('pointerdown', e => { if (inEd(e)) return; const P = PG[pgK]; if (P && P.down) P.down(e) })
    // 长按大图、拖进分类（17.3）：手指移动、松开、被浏览器拿去滚动时都要知道
    for (const ty of ['pointermove', 'pointerup', 'pointercancel']) el.addEventListener(ty, e => { const P = PG[pgK]; if (P && P.ptr) P.ptr(e) })
    // 拖动时不让页面跟着滚
    el.addEventListener('touchmove', e => { const P = PG[pgK]; if (P && P.tmove) P.tmove(e) }, { passive: false })
    el.addEventListener('contextmenu', e => { if (inEd(e)) return; const P = PG[pgK]; if (P && P.ctx) P.ctx(e) })
  })
  // 标题左边那一格：在某个分类里面时显示「分类角色 / 分类用户」
  function pgSegLbl() {
    const sg = PG_SEG[pgK], b = $('[data-sv="0"]', pgEl()); if (!sg || !b) return
    b.textContent = pgMode.startsWith('f:') ? (pgK === 'char' ? '分类角色' : '分类用户') : sg[0]
  }
  function pgOpen(k) {
    const P = PG[k]; if (!P) return
    peDrop()
    pgK = k; pgQ = ''; pgMulti = false; pgSel.clear(); pgV = 0
    pgMode = P.fold ? 'fold' : 'all'; pgTF.clear(); pgTO = false; pgTM = false
    const el = pgEl(), sg = PG_SEG[k]
    const list = '<div class="tb"></div><div class="mn btns"></div><div class="tagbar"></div><div class="bd"></div>'
    el.innerHTML = sg
      ? hdSeg(sg[0], sg[1], 0) + `<div class="pvs"><div class="pv" data-pv="0">${list}</div><div class="pv tsp-ed" data-pv="1" hidden></div></div>` + FD
      : hd(P.title) + list + FD
    $('.mn', el).innerHTML = P.menu || ''
    pgSegLbl(); pgBar(); pgTagbar(); pgList()
    lyOpen(el, pgBack)
    $('.bd', el).scrollTop = 0
  }
  // 换到分类页、全部、某个分类：内容左右滑动
  function pgGo(m) {
    pgMode = m; pgMulti = false; pgSel.clear(); pgQ = ''
    pgSegLbl(); pgBar(); pgTagbar()
    const b = $('.bd', pgEl())
    slide(b, m !== 'fold', () => { pgList(); if (b) b.scrollTop = 0 })
  }
  // 右上角的 × 和空白处：编辑页有改动时先问是否保存
  async function pgBack() { if (await peLeave()) pgClose() }
  function pgClose() { clearInterval(pgWT); if (wpDrag) dgEnd(false); if (peHost) peDrop(); lyClose(pgEl()) }
  // 切到左边（0 列表）或右边（1 编辑）；fill 在旧内容滑出后换内容
  function pgShow(i, fill) {
    const el = pgEl(), box = $('.pvs', el), seg = $('[data-seg]', el)
    if (seg) seg.dataset.i = String(i)
    const go = () => {
      if (fill) fill()
      if (box) $$('.pv', box).forEach(p => { p.hidden = p.dataset.pv !== String(i) })
      pgV = i
    }
    if (!box || pgV === i) return go()
    slide(box, i === 1, go)
  }
  // 编辑某一个：id 为 null 时新建。正在编辑另一个而且有改动时，先问是否保存
  async function pgEdit(id) {
    const k = pgK
    if (!(await peLeave())) return
    const st = await peMake(k, id); if (!st || pgK !== k) return
    const host = $('.pv[data-pv="1"]', pgEl()); if (!host) return
    pgShow(1, () => { peRender(st, host); const b = $('.bd', host); if (b) b.scrollTop = 0 })
  }
  // 标题的切换开关：从列表切到编辑时，编辑的是现在正在用的角色或用户；切回列表时，有改动先问是否保存
  async function pgSeg() {
    const P = PG[pgK]; if (!P || !PG_SEG[pgK]) return
    if (pgV === 1) { if (!(await peLeave())) return; return pgShow(0, pgList) }
    const cur = P.cur()
    if (!cur) return toast(pgK === 'char' ? '现在没有打开角色。长按卡片后点铅笔，可以编辑那一个' : '现在没有正在用的用户', 'info')
    pgEdit(cur)
  }
  function pgBar() { const P = PG[pgK]; if (P) $('.tb', pgEl()).innerHTML = P.bar() }
  function pgTagbar() { const P = PG[pgK]; if (P) $('.tagbar', pgEl()).innerHTML = P.tagbar ? P.tagbar() : '' }
  function pgList() {
    const P = PG[pgK]; if (!P) return
    const el = pgEl()
    el.classList.toggle('multi', pgMulti)
    el.classList.toggle('grid', pgMode === 'fold' || !!(P.grid && P.grid()))
    el.classList.toggle('srch', !!pgQ.trim())
    $('.bd', el).innerHTML = P.list()
    pgSig = P.sig ? P.sig() : ''
  }
  // 侧边栏刷新时调用：列表内容变了（比如导入了新角色）就重画，否则只更新「当前正在用」的高亮
  function pgMark() {
    const el = D.getElementById('tsp'); if (!lyOn(el)) return
    const P = PG[pgK]; if (!P) return
    if (P.sig && !pgMulti && !wpDrag && P.sig() !== pgSig) return pgList()
    const cur = P.cur ? P.cur() : ''
    $$('[data-id]', el).forEach(x => x.classList.toggle('cur', x.dataset.id === cur))
  }
  // 导入之类的操作：之后 16 秒内每 0.8 秒看一次列表有没有变
  function pgWatch() {
    let n = 0; clearInterval(pgWT)
    pgWT = setInterval(() => { if (++n > 20 || !lyOn(D.getElementById('tsp'))) return clearInterval(pgWT); pgMark() }, 800)
  }
  function pgInput(e) {
    const t = e.target, P = PG[pgK]; if (!P) return
    if (t.type === 'search' && t.closest('.tb')) { if (e.type === 'input') { pgQ = t.value; pgList() } return }
    if (P.input) P.input(t, e)
  }

  // ---------- 17.2 方形头像：编辑页裁的方形图用在各处的圆形头像上，聊天消息里的头像也换掉 ----------
  let sqMo = null, sqT = 0
  function sqChat() {
    if (typingInSend()) return afterTyping(sqChat)
    const map = S().sqav || {}
    $$('#chat .mes .avatar img').forEach(img => {
      const src = img.getAttribute('src') || ''
      if (img.dataset.tsSq && src === img.dataset.tsSq) return
      const t = (src.match(/[?&]type=(\w+)/) || [])[1], f = (src.match(/[?&]file=([^&]+)/) || [])[1]
      if (!t || !f) return
      let n = f; try { n = decodeURIComponent(f) } catch (e) {}
      const p = map[(t === 'persona' ? 'u:' : 'c:') + n]; if (!p) return
      img.dataset.tsSq = p; img.src = p
    })
  }
  const sqSoon = () => { clearTimeout(sqT); sqT = setTimeout(sqChat, 60) }
  function sqStart() {
    const chat = $('#chat')
    if (chat) { sqMo = new W.MutationObserver(sqSoon); sqMo.observe(chat, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] }) }
    sqChat()
  }
  function sqStop() { clearTimeout(sqT); if (sqMo) { sqMo.disconnect(); sqMo = null } }

  // ---------- 17.3 角色和用户共用的列表：分类、搜索、标签筛选、A-Z 排序、大图、多选删除、加号 ----------
  // o：title、ph 搜索提示、addT 加号的说明、none 空列表的提示、menu 加号的选项、items() 条目、cur()、grid() / setGrid(v)
  //    menuClick(k) 点加号的选项、use(id) 切换、pin / copy / del(ids)；allTags() / tagAdd(n) / tagDel(n) 标签；exp(id) 导出（可选，没有就不显示导出图标）
  // 条目：{ id, name, sub 备注, tags, pin, av 缩略图, big 长方形大图, find 搜索用的文字 }
  // 大图模式：长按卡片（电脑上右键）在名字上面弹出导出、复制、删除、置顶、编辑（分类里多一个移出分类）；点别处收起，收起的那一下不切换
  // 分类页：长按未分类的卡片，弹出图标后手指不松开直接拖到分类上；电脑上按住卡片直接拖。长按分类（电脑上右键）可以重命名、删除
  // 多选：分类页和全部列表里，勾选后可以一起删除，或者一起放进分类（新建或选已有的）；某个分类里面，勾选后可以一起删除，或者一起移出这个分类
  const WP_LP = 480   // 长按多久弹出（毫秒）
  const FD_NEW = '＋ 新建分类'
  let wpLp = null, wpNo = 0, wpPT = '', wpHold = null, wpDrag = null, fdLp = null
  const wpGrid = () => { const el = D.getElementById('tsp'); return !!el && el.classList.contains('grid') && !pgMulti }
  const wpRow = t => (t && t.closest) ? t.closest('.bd .row[data-id]') : null
  function wpShut() { const el = D.getElementById('tsp'); if (el) $$('.row.op', el).forEach(x => x.classList.remove('op')) }
  function wpOpen(row) {
    wpShut(); row.classList.add('op'); wpNo = Date.now()
    try { if (W.navigator.vibrate) W.navigator.vibrate(10) } catch (e) {}
  }
  function wpStop() { if (wpLp) { clearTimeout(wpLp.t); wpLp = null } }

  // 分类：S().fold[char 或 user] = { list: [{ id, name }], map: { 角色或用户的 id: 分类 id } }；一个只在一个分类里
  function fdOf(k) {
    const s = S(); if (!s.fold || typeof s.fold !== 'object') s.fold = {}
    let f = s.fold[k]; if (!f || typeof f !== 'object') f = s.fold[k] = {}
    if (!Array.isArray(f.list)) f.list = []
    if (!f.map || typeof f.map !== 'object') f.map = {}
    return f
  }
  const fdName = (k, id) => (fdOf(k).list.find(x => x.id === id) || {}).name || ''
  // 新建一个分类，返回它的 id；名字和已有的重复时用已有的那个
  async function fdMake() {
    const r = await ask({ title: '新建分类', input: '', ph: '分类名称', ok: '新建', pri: true })
    if (!r || !r.val) return ''
    const f = fdOf(pgK), old = f.list.find(x => x.name === r.val); if (old) return old.id
    const fd = { id: uid(), name: r.val }; f.list.push(fd); save()
    return fd.id
  }
  async function fdNew() {
    const f = fdOf(pgK), n = f.list.length, id = await fdMake(); if (!id) return
    pgList()
    if (f.list.length === n) return toast('已经有同名的分类了', 'warning')
    toast(touchDev() ? '已新建。长按未分类的卡片，不松手拖到分类上' : '已新建。按住未分类的卡片拖到分类上', 'success')
  }
  // 多选后放进分类：选新建或已有的分类
  async function fdPut(ids) {
    const f = fdOf(pgK)
    const r = await ask({ title: `放进分类（${ids.length} 个）`, choose: [FD_NEW].concat(f.list.map(x => x.name)) })
    if (!r || !r.val) return false
    const fid = r.val === FD_NEW ? await fdMake() : ((f.list.find(x => x.name === r.val) || {}).id || '')
    if (!fid) return false
    ids.forEach(id => { f.map[id] = fid }); save()
    toast(`已把 ${ids.length} 个放进「${fdName(pgK, fid)}」`, 'success')
    return true
  }
  async function fdMenu(fid) {
    const f = fdOf(pgK), x = f.list.find(y => y.id === fid); if (!x) return
    const r = await ask({ title: x.name, choose: ['重命名', '删除分类'] })
    if (!r || !r.val) return
    if (r.val === '重命名') {
      const q = await ask({ title: '重命名分类', input: x.name, ph: '分类名称', ok: '确定', pri: true })
      if (q && q.val && q.val !== x.name) { x.name = q.val; save(); pgSegLbl(); pgList() }
      return
    }
    const q = await ask({ title: '删除分类', info: `要删除「${x.name}」。里面的${pgK === 'char' ? '角色' : '用户'}不会删除，会回到未分类。` })
    if (!q) return
    f.list = f.list.filter(y => y !== x)
    for (const k in f.map) if (f.map[k] === fid) delete f.map[k]
    save()
    toast('已删除分类', 'success')
    if (pgMode === 'f:' + fid) return pgGo('fold')
    pgList()
  }
  // 拖进分类：跟着手指走一张小图，拖到分类上时分类亮起来；拖到上下边缘时自动滚动
  function dgStart(row, e) {
    wpShut()
    const img = $('.av img', row), g = D.createElement('div'); g.id = 'tsp-ghost'
    g.innerHTML = img ? `<img alt="" src="${esc(img.currentSrc || img.src)}">` : ''
    D.body.appendChild(g)
    row.classList.add('drag')
    wpDrag = { row, id: row.dataset.id, g, over: null }
    dgMove(e)
  }
  function dgMove(e) {
    const d = wpDrag; if (!d) return
    d.g.style.transform = `translate(${e.clientX - 32}px,${e.clientY - 48}px)`
    const o = D.elementFromPoint(e.clientX, e.clientY), f = o && o.closest && o.closest('#tsp .fd[data-fid]')
    if (d.over !== f) { if (d.over) d.over.classList.remove('drop'); if (f) f.classList.add('drop'); d.over = f || null }
    const bd = $('.bd', pgEl())
    if (bd) { const r = bd.getBoundingClientRect(); if (e.clientY < r.top + 40) bd.scrollTop -= 10; else if (e.clientY > r.bottom - 40) bd.scrollTop += 10 }
  }
  function dgEnd(drop) {
    const d = wpDrag; if (!d) return
    wpDrag = null; wpNo = Date.now()
    d.g.remove(); d.row.classList.remove('drag')
    if (d.over) d.over.classList.remove('drop')
    if (!drop || !d.over) return
    const fid = d.over.dataset.fid
    fdOf(pgK).map[d.id] = fid; save(); pgList()
    toast('已放进「' + fdName(pgK, fid) + '」', 'success')
  }
  // 多选结束：关掉多选，搜索栏、标签栏、列表一起重画
  function pgMultiOff() { pgMulti = false; pgSel.clear(); pgBar(); pgTagbar() }

  function whoPage(o) {
    // 标签：添加时名字重复不加
    const tgAdd = inp => {
      const n = inp && inp.value.trim(); if (!n) return
      if (o.allTags().includes(n)) return toast('已经有这个标签了', 'info')
      if (o.tagAdd(n) === false) return toast('没能添加标签', 'warning')
      inp.value = ''; pgTagbar()
      const i = $('[data-ptn]', pgEl()); if (i) i.focus()
    }
    // 一张卡片：drag 可以拖进分类；inF 在分类里面，多一个移出分类；有 o.exp 时，复制左边多一个导出
    const card = (x, big, cur, drag, inF) => {
      const small = sqImg(pgK, x.id) || x.av
      const img = big ? `<img alt="" loading="lazy" draggable="false" src="${esc(bust(x.big))}" data-fb="${esc(small)}">` : `<img alt="" loading="lazy" src="${esc(small)}">`
      const sub = x.sub ? `<span class="sm" title="${esc(x.sub)}">${esc(x.sub)}</span>` : ''
      const tags = x.tags.length ? `<div class="tags">${x.tags.map(n => `<span class="chip">${esc(n)}</span>`).join('')}</div>` : ''
      return `<div class="row${x.id === cur ? ' cur' : ''}" data-id="${esc(x.id)}"${drag ? ' data-drag="1"' : ''}>
        <div class="pick" data-pick="1"><span class="ck${pgSel.has(x.id) ? ' on' : ''}"><i class="fa-solid fa-check"></i></span><span class="av">${img}</span>
          <div class="txt"><span class="nm" title="${esc(x.name)}">${esc(x.name)}</span>${sub}${tags}</div></div>
        <div class="acts">
          ${o.exp ? '<button type="button" class="ab" data-ra="exp" title="导出"><i class="fa-solid fa-file-export"></i></button>' : ''}
          <button type="button" class="ab" data-ra="copy" title="复制"><i class="fa-solid fa-copy"></i></button>
          <button type="button" class="ab" data-ra="del" title="删除"><i class="fa-solid fa-trash-can"></i></button>
          <button type="button" class="ab${x.pin ? ' on' : ''}" data-ra="pin" title="${x.pin ? '取消置顶' : '置顶'}"><i class="fa-solid fa-thumbtack"></i></button>
          ${inF ? '<button type="button" class="ab" data-ra="out" title="移出分类"><i class="fa-solid fa-folder-minus"></i></button>' : ''}
          <button type="button" class="ab" data-ra="edit" title="编辑"><i class="fa-solid fa-pencil"></i></button></div></div>`
    }
    return {
      title: o.title, menu: o.menu || '', cur: o.cur, grid: o.grid, fold: true,
      sig: () => o.items().map(x => [x.id, x.name, x.sub || '', x.pin ? 1 : 0, x.tags.join(','), sqImg(pgK, x.id)].join(':')).join('|') + '#' + JSON.stringify(fdOf(pgK)),
      // 带 del 类的按钮只在多选时显示（见 2.9）
      bar: () => {
        const q = `<input type="search" class="fi" placeholder="${esc(o.ph)}" value="${esc(pgQ)}">`
        const multi = `<button type="button" class="ib${pgMulti ? ' on' : ''}" data-pa="multi" title="多选"><i class="fa-solid fa-list-check"></i></button>
          <button type="button" class="ib del bad" data-pa="mdel" title="删除选中的"><i class="fa-solid fa-trash-can"></i></button>`
        if (pgMode === 'fold') return q + `<button type="button" class="ib" data-pa="all" title="展开全部"><i class="fa-solid fa-expand"></i></button>${multi}
          <button type="button" class="ib" data-pa="nf" title="${pgMulti ? '把选中的放进分类' : '新建分类'}"><i class="fa-solid fa-folder-plus"></i></button>
          <button type="button" class="ib add" data-pa="add" title="${esc(o.addT)}"><i class="fa-solid fa-plus"></i></button>`
        const grp = pgMode.startsWith('f:')
          ? '<button type="button" class="ib del" data-pa="mout" title="把选中的移出这个分类"><i class="fa-solid fa-folder-minus"></i></button>'
          : '<button type="button" class="ib del" data-pa="nf" title="把选中的放进分类"><i class="fa-solid fa-folder-plus"></i></button>'
        return `<button type="button" class="ib" data-pa="home" title="回到分类"><i class="fa-solid fa-folder-tree"></i></button>` + q + `
          <button type="button" class="ib" data-pa="sort" title="切换排序"><span>${pgDir() < 0 ? 'Z-A' : 'A-Z'}</span></button>
          <button type="button" class="ib${o.grid() ? ' on' : ''}" data-pa="grid" title="大图"><i class="fa-solid fa-table-cells-large"></i></button>${multi}${grp}
          <button type="button" class="ib add" data-pa="add" title="${esc(o.addT)}"><i class="fa-solid fa-plus"></i></button>`
      },
      // 展开标签：点开后点标签筛选（可以多选，挂了任意一个就显示）；右边的标签图标添加和删除标签。多选时下面多一行提示
      tagbar: () => {
        const all = o.allTags(), n = pgTF.size
        const chips = all.map(t => `<button type="button" class="tg${pgTF.has(t) ? ' on' : ''}" data-tf="${esc(t)}"><span class="t">${esc(t)}</span>${pgTM ? `<span class="x" data-tx="${esc(t)}" title="删除这个标签"><i class="fa-solid fa-xmark"></i></span>` : ''}</button>`).join('')
          || '<span class="empty" style="padding:0">还没有标签，点右边的标签图标添加</span>'
        const tip = !pgMulti ? '' : `<div class="note">${pgMode.startsWith('f:')
          ? '多选中：勾选卡片后，点右上角的垃圾桶删除，或点文件夹减号移出这个分类'
          : pgMode === 'fold'
            ? '多选中：勾选未分类的卡片后，点右上角的垃圾桶删除，或点文件夹加号放进分类（可以新建分类）'
            : '多选中：勾选卡片后，点右上角的垃圾桶删除，或点文件夹加号放进分类（可以新建分类）'}</div>`
        return `<div class="fold${pgTO ? ' op' : ''}"><div class="fh" data-pto="1"><i class="fa-solid fa-tags"></i>展开标签${n ? `<span class="sm">已选 ${n} 个</span>` : ''}<i class="fa-solid fa-chevron-right ch"></i></div>
          <div class="fb"><div class="trow"><div class="chips">${chips}</div><button type="button" class="ib${pgTM ? ' on' : ''}" data-ptm="1" title="添加和删除标签"><i class="fa-solid fa-tags"></i></button></div>
          ${pgTM ? '<div class="tbox"><input type="text" class="fi" data-ptn placeholder="输入标签名，回车添加"><button type="button" class="ib add" data-pta="1" title="添加"><i class="fa-solid fa-plus"></i></button></div>' : ''}</div></div>${tip}`
      },
      // 置顶的排在最前，其余按名字排序；名字相同时按备注排序
      list() {
        const q = pgQ.trim().toLowerCase(), cur = o.cur(), dir = pgDir()
        const f = fdOf(pgK), fids = new Set(f.list.map(x => x.id))
        const fidOf = x => { const v = f.map[x.id]; return v && fids.has(v) ? v : '' }
        const sortA = a => a.sort((a, b) => (b.pin - a.pin) || dir * a.name.localeCompare(b.name, 'zh') || dir * String(a.sub || '').localeCompare(String(b.sub || ''), 'zh'))
        const tagOk = x => !pgTF.size || x.tags.some(t => pgTF.has(t))
        const all = o.items()
        if (pgMode.startsWith('f:') && !fids.has(pgMode.slice(2))) pgMode = 'fold'
        // 分类页：上面是玻璃文件夹（只写分类名），下面是未分类的大图；搜索时直接显示全部里搜到的
        if (pgMode === 'fold' && !q) {
          const fdh = f.list.map(fd => {
            const c = sortA(all.filter(x => fidOf(x) === fd.id))[0]
            const img = c ? `<img alt="" loading="lazy" draggable="false" src="${esc(bust(c.big))}" data-fb="${esc(sqImg(pgK, c.id) || c.av)}">` : '<i class="fa-solid fa-folder-open"></i>'
            return `<div class="fd" data-fid="${esc(fd.id)}"><div class="fbk"></div><div class="fcv">${img}</div><div class="ftb"></div>
              <div class="fgl"><span class="fn" title="${esc(fd.name)}">${esc(fd.name)}</span></div></div>`
          }).join('')
          const un = sortA(all.filter(x => !fidOf(x) && tagOk(x)))
          return (fdh ? `<div class="fds">${fdh}</div>` : '<div class="empty">还没有分类，点上面的文件夹加号新建</div>')
            + '<b class="sub">未分类</b>'
            + (un.length ? '<div class="lst">' + un.map(x => card(x, true, cur, true, false)).join('') + '</div>' : `<div class="empty">${pgTF.size ? '没有符合的' : '都分好类了'}</div>`)
        }
        let arr = all.filter(x => (!q || x.find.toLowerCase().includes(q)) && tagOk(x)), head = '', inF = false
        if (pgMode.startsWith('f:')) { const fid = pgMode.slice(2); arr = arr.filter(x => fidOf(x) === fid); head = `<b class="sub">${esc(fdName(pgK, fid))}</b>`; inF = true }
        sortA(arr)
        if (!arr.length) return head + `<div class="empty">${q || pgTF.size ? '没有符合的结果' : inF ? '这个分类还是空的。回到分类，把卡片拖进来' : o.none}</div>`
        const big = pgMode === 'fold' || o.grid()
        return head + '<div class="lst">' + arr.map(x => card(x, big, cur, false, inF)).join('') + '</div>'
      },
      // 按下：分类长按出菜单；卡片长按弹出图标（未分类的接着拖动）；电脑上按住未分类的卡片直接拖
      down(e) {
        wpPT = e.pointerType || ''
        const fdEl = e.target.closest && e.target.closest('.bd .fd[data-fid]')
        if (fdEl) {
          if (wpPT !== 'mouse') {
            if (fdLp) clearTimeout(fdLp.t)
            fdLp = { x: e.clientX, y: e.clientY, t: setTimeout(() => { fdLp = null; wpNo = Date.now(); try { if (W.navigator.vibrate) W.navigator.vibrate(10) } catch (er) {} fdMenu(fdEl.dataset.fid) }, WP_LP) }
          }
          return
        }
        if (!wpGrid()) return
        const row = wpRow(e.target); if (!row || e.target.closest('.acts')) return
        const dr = row.dataset.drag === '1', x = e.clientX, y = e.clientY
        if (wpPT === 'mouse') { if (dr && e.button === 0) wpHold = { row, x, y, mouse: true }; return }
        wpStop()
        wpLp = { x, y, t: setTimeout(() => { wpLp = null; wpOpen(row); if (dr) wpHold = { row, x, y } }, WP_LP) }
      },
      ptr(e) {
        if (wpDrag) {
          if (e.type === 'pointermove') { e.preventDefault(); return dgMove(e) }
          wpHold = null; return dgEnd(e.type === 'pointerup')
        }
        if (wpHold) {
          if (e.type === 'pointermove') {
            if (Math.hypot(e.clientX - wpHold.x, e.clientY - wpHold.y) > 8) {
              const r = wpHold.row; wpHold = null
              try { pgEl().setPointerCapture(e.pointerId) } catch (er) {}
              return dgStart(r, e)
            }
          } else wpHold = null
        }
        if (fdLp && (e.type !== 'pointermove' || Math.hypot(e.clientX - fdLp.x, e.clientY - fdLp.y) > 10)) { clearTimeout(fdLp.t); fdLp = null }
        if (!wpLp) return
        if (e.type === 'pointermove' && Math.hypot(e.clientX - wpLp.x, e.clientY - wpLp.y) <= 10) return
        wpStop()
      },
      tmove(e) { if (wpDrag || (wpHold && !wpHold.mouse)) e.preventDefault() },
      // 右键：电脑上弹出图标或分类菜单；手机长按时系统也会发出右键，这里只拦住系统菜单，由长按处理
      ctx(e) {
        const fdEl = e.target.closest && e.target.closest('.bd .fd[data-fid]')
        if (fdEl) { e.preventDefault(); if (wpPT === 'touch' || wpPT === 'pen') return; return void fdMenu(fdEl.dataset.fid) }
        const row = wpRow(e.target); if (!row || !wpGrid()) return
        e.preventDefault()
        if (wpPT === 'touch' || wpPT === 'pen') return
        wpOpen(row)
      },
      input(t, e) { if (t.matches('[data-ptn]') && e.type === 'change') tgAdd(t) },
      async click(t) {
        const el = pgEl()
        // 长按、右键、拖动松手后的那一下点击不算
        if (Date.now() - wpNo < 600 && !t.closest('.acts')) return
        // 图标开着时：点图标以外的地方先收起；点在卡片上只收起，不切换
        if ($('.row.op', el) && !t.closest('.row.op .acts')) { wpShut(); if (wpRow(t)) return }
        const a = t.closest('[data-pa]')
        if (a) {
          const k = a.dataset.pa
          if (k === 'all') return pgGo('all')
          if (k === 'home') return pgGo('fold')
          if (k === 'nf') {
            if (!pgMulti) return fdNew()
            if (!pgSel.size) return toast('先勾选要放进分类的卡片', 'info')
            if (await fdPut([...pgSel])) pgMultiOff()
            return pgList()
          }
          if (k === 'mout') {
            if (!pgSel.size) return toast('先勾选要移出分类的卡片', 'info')
            const f = fdOf(pgK), n = pgSel.size
            pgSel.forEach(id => { delete f.map[id] }); save()
            pgMultiOff(); pgList()
            return toast(`已把 ${n} 个移出分类`, 'success')
          }
          if (k === 'sort') { const s = S(); s.pgSort = Object.assign({}, s.pgSort, { [pgK]: pgDir() < 0 ? 1 : -1 }); save(); pgBar(); return pgList() }
          if (k === 'grid') { o.setGrid(!o.grid()); pgBar(); return pgList() }
          if (k === 'multi') { pgMulti = !pgMulti; pgSel.clear(); pgBar(); pgTagbar(); return pgList() }
          if (k === 'add') return void $('.mn', el).classList.toggle('on')
          if (k === 'mdel') {
            if (!pgSel.size) return toast('先勾选要删除的', 'info')
            if (await o.del([...pgSel])) pgMultiOff()
            return pgList()
          }
          return
        }
        const m = t.closest('[data-pm]')
        if (m) { $('.mn', el).classList.remove('on'); return o.menuClick(m.dataset.pm) }
        // 标签栏（× 要放在筛选前面判断）
        if (t.closest('[data-pto]')) { pgTO = !pgTO; return pgTagbar() }
        if (t.closest('[data-ptm]')) { pgTM = !pgTM; pgTagbar(); const i = $('[data-ptn]', el); if (i) i.focus(); return }
        if (t.closest('[data-pta]')) return tgAdd($('[data-ptn]', el))
        const tx0 = t.closest('[data-tx]')
        if (tx0) { const n = tx0.dataset.tx; if (await o.tagDel(n)) { pgTF.delete(n); pgTagbar(); pgList() } return }
        const tf = t.closest('[data-tf]')
        if (tf) { const n = tf.dataset.tf; if (pgTF.has(n)) pgTF.delete(n); else pgTF.add(n); pgTagbar(); return pgList() }
        const fd = t.closest('.fd[data-fid]'); if (fd) return pgGo('f:' + fd.dataset.fid)
        const row = t.closest('.row[data-id]'); if (!row) return
        const id = row.dataset.id, ra = t.closest('[data-ra]')
        if (ra) {
          const k = ra.dataset.ra
          wpShut()
          if (k === 'exp') return o.exp && o.exp(id)
          if (k === 'edit') return peOpen(pgK, id)
          if (k === 'pin') { await o.pin(id); return pgList() }
          if (k === 'copy') { await o.copy(id); return pgList() }
          if (k === 'del') { if (await o.del([id])) pgList(); return }
          if (k === 'out') { delete fdOf(pgK).map[id]; save(); pgList(); return toast('已移出分类', 'success') }
          return
        }
        if (!t.closest('[data-pick]')) return
        // 多选时点一行只勾选；平时点一行切换到它，然后收起页面
        if (pgMulti) {
          if (pgSel.has(id)) pgSel.delete(id); else pgSel.add(id)
          const ck = $('.ck', row); if (ck) ck.classList.toggle('on', pgSel.has(id))
          return
        }
        return o.use(id)
      },
    }
  }

  // ---------- 17.4 编辑页：角色和用户的在列表页右边那一半；API 的从顶端推下来，盖在列表上面。有改动时，离开前先问是否保存 ----------
  // PE：每种编辑页。title(st)、load(id) 读出数据、html(st) 内容、save(st) 保存；可选 click(t)、allTags()、sum(st)、input(t, e)
  // st.big 长方形大图（头部的毛玻璃用），st.avSrc 圆形头像，st.desc 身份描述（算 token 用）
  // peHost：编辑页在列表页里面时是那一半的元素；单独一层（API）时是 null
  const PE = {}
  let peSt = null, peTokT = 0, peHost = null
  const peLayer = () => layer('tsp-ed', 'tsp-ed', el => {
    el.addEventListener('click', peClick)
    for (const t of ['input', 'change']) el.addEventListener(t, peInput)
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-tagn]')) { e.preventDefault(); peTagAdd() } })
  })
  const peEl = () => peHost || peLayer()
  async function peMake(k, id) {
    const E = PE[k]; if (!E) return null
    let st = null
    try { st = await E.load(id || null) } catch (e) { errs(e); return null }
    if (!st) return null
    Object.assign(st, { k, id: id || null, dirty: false, dd: st.dd || {}, tags: st.tags || [], snap: {} })
    const sq = sqImg(k, id); if (sq) st.avSrc = sq
    if (st.big) st.big = bust(st.big)
    return st
  }
  function peRender(st, host) {
    const E = PE[st.k]
    peSt = st; peHost = host || null
    const el = peEl()
    el.innerHTML = (host ? '' : hd(E.title(st))) + `<div class="bd form">${E.html(st)}</div>`
    peHead()
    for (const key in st.dd) ddPaint(key)
    tagPaint(); peTok()
    if (!host) { lyOpen(el, peBack); $('.bd', el).scrollTop = 0 }
  }
  // 角色和用户的列表页开着时，在列表页右边那一半编辑；其余单独打开一层
  async function peOpen(k, id) {
    if (PG_SEG[k] && pgK === k && lyOn(D.getElementById('tsp'))) return pgEdit(id)
    const st = await peMake(k, id); if (st) peRender(st, null)
  }
  function peDrop() { if (peSt) { revoke(peSt.avUrl); revoke(peSt.sqUrl) } peSt = null; peHost = null }
  // 离开编辑页：有改动先问；返回 false 表示留在原地。离开时清掉编辑状态
  async function peLeave() {
    const st = peSt; if (!st) return true
    if (st.dirty) {
      const r = await askSave()
      if (r === 'stay') return false
      if (r === 'save' && !(await peSave())) return false
    }
    if (peSt === st) peDrop()
    return true
  }
  // 关掉单独一层的编辑页（API）
  function peHide() {
    peDrop()
    const el = peLayer()
    lyClose(el, () => { if (!lyOn(el)) el.innerHTML = '' })
    if (pgK) pgList()
  }
  async function peBack() { if (await peLeave()) peHide() }
  async function peSave() {
    const st = peSt; if (!st || st.busy) return false
    st.busy = true
    try { await PE[st.k].save(st); await sqSave(st); st.dirty = false; toast('已保存', 'success'); return true }
    catch (e) { console.error('[侧边栏] 保存失败', e); toast('保存失败：' + why(e), 'error', { timeOut: 8000 }); return false }
    finally { st.busy = false }
  }
  // 保存方形头像：存进图片文件夹，记在 S().sqav 里，旧的那张删掉（长方形图在各页面自己的 save 里上传）
  async function sqSave(st) {
    if (!st.sqBlob || !st.id) return
    const path = await upload(st.sqBlob, 'png')
    if (!path) return toast('方形头像没能存进图片文件夹，这次只保存了长方形图', 'warning', { timeOut: 8000 })
    const s = S(), key = (st.k === 'user' ? 'u:' : 'c:') + st.id
    s.sqav = Object.assign({}, s.sqav)
    const old = s.sqav[key]; s.sqav[key] = path; save()
    if (old && old !== path) delImg(old)
    st.sqBlob = null; sqChat(); later()
  }

  // ---------- 17.5 编辑页的几种栏目 ----------
  // 头部：上面是长方形图的毛玻璃，方形头像压在分界线上，token 数是右边的灰色小字
  const peHd = src => `<div class="ehd"><div class="cv"></div>
    <div class="lw"><span class="eav" data-pe="av" title="点击更换头像">${src ? `<img alt="" src="${esc(src)}">` : '<i class="fa-solid fa-user"></i>'}</span>
    <span class="tok"><b data-tok>…</b> tokens</span></div><input type="file" accept="image/*" data-pav hidden></div>`
  // 名字在左，输入框在右
  const peText = (zh, k, v, ph) => `<label class="fr"><span class="fl">${zh}</span><input type="text" class="fi" data-pf="${k}" value="${esc(v)}"${ph ? ` placeholder="${esc(ph)}"` : ''}></label>`
  // 长文本：标题在上，输入框在下，下面一条拖动条可以拉高
  const peArea = (zh, k, v, big) => `<label class="fld"><span class="lb">${zh}</span><textarea class="fi${big ? ' big' : ''}" data-pf="${k}">${esc(v)}</textarea></label><div class="vsz" title="按住上下拖，改变输入框的高度"></div>`
  // 一行文字加开关：打开开关后展开下面一块，最下面是取消和保存；vkey 是右边那段小字（已选的名字）
  const peBind = (zh, k, on, inner, vkey) => `<div class="sl" data-sl="${k}"><span class="fl">${zh}</span><span class="v" data-ddv="${vkey}"></span>${SW(`data-pt="${k}"`, on)}</div>
    <div class="pbox" data-pbox="${k}">${inner}<div class="btns"><button type="button" data-pbc="${k}">取消</button><button type="button" class="pri" data-pbs="${k}">保存</button></div></div>`
  // 标签：开关打开后，下面是「展开标签」，点开显示全部标签（点一下挂上，再点取下）和新标签的输入框
  const peTagF = on => peBind('标签', 'tOn', on, `<div class="fold" data-tgf><div class="fh" data-pe="tgf"><i class="fa-solid fa-tags"></i>展开标签<span class="sm" data-tgc></span><i class="fa-solid fa-chevron-right ch"></i></div>
    <div class="fb"><div class="chips" data-tagl></div>
    <div class="tbox"><input type="text" class="fi" data-tagn placeholder="输入新标签，回车添加"><button type="button" class="ib add" data-pe="tadd" title="添加"><i class="fa-solid fa-plus"></i></button></div></div></div>`, 'tags')
  // 每个开关管哪几个下拉栏：取消时把这些下拉栏恢复到展开前的样子
  const PB_DD = { tOn: [], uOn: ['users'], wOn: ['main', 'extra', 'book'], cOn: ['chars'] }
  function pbOpen(k, wasOn) {
    const st = peSt, box = st && $(`[data-pbox="${k}"]`, peEl()); if (!box) return
    const sel = {}
    ;(PB_DD[k] || []).forEach(x => { if (st.dd[x]) sel[x] = new Set(st.dd[x].sel) })
    st.snap[k] = { on: wasOn, dirty: st.dirty, tags: k === 'tOn' ? st.tags.slice() : null, sel }
    box.classList.add('op')
  }
  // 收起：keep 为真时保留所选；否则恢复到展开前（开关是刚打开的就一起关掉）
  function pbShut(k, keep) {
    const st = peSt, el = peEl(), box = st && $(`[data-pbox="${k}"]`, el); if (!box) return
    const sn = st.snap[k]; delete st.snap[k]
    box.classList.remove('op')
    if (keep || !sn) return
    if (sn.tags) { st.tags = sn.tags; tagPaint() }
    for (const x in sn.sel) { st.dd[x].sel = sn.sel[x]; ddPaint(x) }
    st[k] = sn.on
    const i = $(`[data-pt="${k}"]`, el); if (i) i.checked = sn.on
    st.dirty = sn.dirty
  }
  // 头部的毛玻璃：用长方形图（刚裁的优先），没有时用主题色
  function peHead() {
    const st = peSt, h = st && $('.ehd', peEl()); if (!h) return
    const u = st.avUrl || st.big
    h.classList.toggle('img', !!u)
    if (u) h.style.setProperty('--tsp-hbg', `url("${String(u).replace(/"/g, '%22')}")`); else h.style.removeProperty('--tsp-hbg')
  }
  // 身份描述的 token 数：停手 0.3 秒后再算
  function peTok() {
    clearTimeout(peTokT)
    peTokT = setTimeout(async () => {
      const st = peSt, b = $('[data-tok]', peEl()); if (!st || !b) return
      const n = await tokens(st.desc || '')
      if (peSt === st) b.textContent = n == null ? '—' : String(n)
    }, 300)
  }

  // ---------- 17.6 裁剪头像：先裁方形，点「确定」后裁长方形，再点「确定」两张都生成；长方形那一步可以点「上一步」回去改方形 ----------
  // 方形用作各处的圆形头像，长方形用作角色卡展示（大图、编辑页顶部、聊天背景）
  const AV_R = 1.5   // 长方形的高宽比（2:3），框也按这个比例
  function avCrop(file) {
    const st = peSt; if (!st) return
    const src = W.URL.createObjectURL(file), mem = {}
    let mode = 'sq'
    drawSt = null; cbSt = null; pts.clear(); crop = { pending: true }
    const z = fxOpen('裁剪头像', `<div class="note c" data-avn></div>
      <div class="btns"><button type="button" data-avc="no">取消</button><button type="button" class="pri" data-avc="ok">确定</button></div>`, AV_R)
    const el = fxEl(), box = $('.tsx-ed', el), ctl = $('.tsx-ctl', el), BW = z.w, BH = z.h
    box.classList.add('tsx-crop')
    box.innerHTML = '<div class="cw tsx-crop"><img alt="" draggable="false"></div><div class="cfr"></div>'
    const wrap = $('.cw', box), frame = $('.cfr', box), img = $('img', box)
    // 两种形状在框里的范围：长方形占满整个框；方形宽度和框一样，上下居中
    const fr = m => m === 'sq' ? { x: 0, y: (BH - BW) / 2, w: BW, h: BW } : { x: 0, y: 0, w: BW, h: BH }
    const def = m => { const f = fr(m), w = img.naturalWidth, h = img.naturalHeight, base = Math.max(f.w / w, f.h / h); return { Vw: f.w, Vh: f.h, base, z: 1, x: (f.w - w * base) / 2, y: (f.h - h * base) / 2 } }
    const keep = () => { const c = crop; if (c && c.img) mem[mode] = { Vw: c.Vw, Vh: c.Vh, base: c.base, z: c.z, x: c.x, y: c.y } }
    const show = () => {
      const f = fr(mode)
      for (const x of [wrap, frame]) Object.assign(x.style, { left: f.x + 'px', top: f.y + 'px', width: f.w + 'px', height: f.h + 'px' })
      frame.classList.toggle('sq', mode === 'sq')
      crop = Object.assign({ img, box: wrap, w: img.naturalWidth, h: img.naturalHeight, g: null }, mem[mode] || def(mode))
      cropDraw()
    }
    // 下面的说明和左边按钮：第一步是「取消」，第二步是「上一步」
    const paint = () => {
      $('[data-avn]', ctl).innerHTML = (mode === 'sq' ? '第一步：裁方形头像' : '第二步：裁长方形图片')
        + '<br>方形用作头像，长方形用作角色卡展示<br>双指缩放，单指拖动，电脑上用滚轮缩放'
      $('[data-avc="no"]', ctl).textContent = mode === 'sq' ? '取消' : '上一步'
    }
    const out = (m, OW) => {
      const p = mem[m] || def(m), OH = Math.round(OW * p.Vh / p.Vw), s = p.base * p.z, cv = mkc(OW, OH), g = cv.getContext('2d')
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'
      g.drawImage(img, -p.x / s, -p.y / s, p.Vw / s, p.Vh / s, 0, 0, OW, OH)
      return new Promise(r => { try { cv.toBlob(r, 'image/png') } catch (e) { r(null) } })
    }
    paint()
    img.onload = show
    img.onerror = () => { revoke(src); crop = null; toast('图片读不出来，换一张试试', 'warning'); fxClose() }
    img.src = src
    ctl.addEventListener('click', async e => {
      e.stopPropagation()
      const b = e.target.closest && e.target.closest('[data-avc]'); if (!b) return
      if (b.dataset.avc === 'no') {
        if (mode === 'rect') { keep(); mode = 'sq'; show(); return paint() }
        revoke(src); return fxClose()
      }
      if (!img.naturalWidth) return
      keep()
      if (mode === 'sq') { mode = 'rect'; show(); return paint() }
      const [rect, sq] = await Promise.all([out('rect', 800), out('sq', 512)])
      revoke(src); fxClose()
      if (!rect || !sq) return toast('裁剪失败', 'error')
      if (peSt !== st) return
      revoke(st.avUrl); revoke(st.sqUrl)
      st.avFile = new W.File([rect], 'avatar.png', { type: 'image/png' }); st.avUrl = W.URL.createObjectURL(rect)
      st.sqBlob = sq; st.sqUrl = W.URL.createObjectURL(sq); st.dirty = true
      const av = $('.eav', peEl()); if (av) av.innerHTML = `<img alt="" src="${esc(st.sqUrl)}">`
      peHead()
    })
  }

  // ---------- 17.7 编辑页里的点击和输入 ----------
  function peClick(e) {
    const st = peSt, t = e.target, el = peEl(); if (!st) return
    const b = t.closest('[data-pe]')
    if (b) {
      const k = b.dataset.pe
      if (k === 'av') { const f = $('[data-pav]', el); if (f) { f.value = ''; f.click() } return }
      if (k === 'tadd') return peTagAdd()
      // 展开标签：点开或收起全部标签
      if (k === 'tgf') { const f = b.closest('.fold'); if (f) f.classList.toggle('op'); return }
    }
    const ps0 = t.closest('[data-pbs]'); if (ps0) return pbShut(ps0.dataset.pbs, true)
    const pc = t.closest('[data-pbc]'); if (pc) return pbShut(pc.dataset.pbc, false)
    // 开关开着时，点这一行展开或收起（收起时保留所选）
    const sl = t.closest('.sl[data-sl]')
    if (sl) {
      if (t.closest('.ts-sw')) return
      const k = sl.dataset.sl; if (!st[k]) return
      const box = $(`[data-pbox="${k}"]`, el); if (!box) return
      return box.classList.contains('op') ? pbShut(k, true) : pbOpen(k, true)
    }
    const tg = t.closest('[data-tg]')
    if (tg) { const n = tg.dataset.tg, i = st.tags.indexOf(n); if (i < 0) st.tags.push(n); else st.tags.splice(i, 1); st.dirty = true; return tagPaint() }
    const o = t.closest('[data-ddo]'); if (o) { ddPick(o.dataset.ddo, o.dataset.v); st.dirty = true; return }
    const E = PE[st.k]; if (E.click) safe(E.click)(t, e)
  }
  function peInput(e) {
    const st = peSt, t = e.target; if (!st) return
    if (t.dataset.ddq) { st.dd[t.dataset.ddq].q = t.value; return ddPaint(t.dataset.ddq) }
    if (t.dataset.tagn !== undefined) return   // 新标签：回车或点加号才添加
    if (t.matches('[data-pav]')) { if (e.type === 'change' && t.files && t.files[0]) avCrop(t.files[0]); return }
    if (t.dataset.pf) {
      if (t.tagName === 'SELECT' && e.type !== 'change') return
      st[t.dataset.pf] = t.value; st.dirty = true
      if (t.dataset.pf === 'desc') peTok()
      const E = PE[st.k]; if (E.input) E.input(t, e)
      return
    }
    // 开关：打开时展开下面一块；关掉时收起
    if (t.dataset.pt) {
      if (e.type !== 'change') return
      const k = t.dataset.pt
      if (t.checked) { pbOpen(k, false); st[k] = true }
      else { delete st.snap[k]; const box = $(`[data-pbox="${k}"]`, peEl()); if (box) box.classList.remove('op'); st[k] = false }
      st.dirty = true
      return
    }
    const E = PE[st.k]; if (E.input) E.input(t, e)
  }

  // ---------- 17.8 编辑页的下拉栏和标签 ----------
  // 下拉栏：st.dd[key] = { multi 是否多选, sel Set 已选的值, opts [{ v, t 名字, s 备注 }], q 搜索 }
  const ddHtml = (key, on) => `<div class="dd${on ? ' on' : ''}" data-dd="${key}"><input type="search" class="fi" placeholder="搜索" data-ddq="${key}"><div class="opts" data-ddl="${key}"></div></div>`
  function ddText(d) {
    const ns = [...d.sel].map(v => (d.opts.find(o => o.v === v) || { t: v }).t)
    return ns.length ? ns.join('、') : '未选择'
  }
  function ddPaint(key) {
    const st = peSt, d = st && st.dd[key], el = peEl(); if (!d) return
    const box = $(`[data-ddl="${key}"]`, el)
    if (box) {
      const q = String(d.q || '').trim().toLowerCase()
      const list = d.opts.filter(o => !q || (o.t + ' ' + (o.s || '')).toLowerCase().includes(q))
      box.innerHTML = list.map(o => `<div class="opt${d.sel.has(o.v) ? ' on' : ''}" data-ddo="${key}" data-v="${esc(o.v)}"><i class="ok"></i>
        <span class="t" title="${esc(o.t)}">${esc(o.t)}${o.s ? `<span class="s">${esc(o.s)}</span>` : ''}</span></div>`).join('')
        || `<div class="empty">${q ? '没有符合的' : '没有可选的'}</div>`
    }
    const v = $(`[data-ddv="${key}"]`, el); if (v) { v.textContent = ddText(d); v.title = v.textContent }
    const E = PE[st.k]; if (E.sum) E.sum(st)
  }
  // 多选：点一下勾上，再点取消；单选：点一下选中，再点一下取消
  function ddPick(key, v) {
    const d = peSt && peSt.dd[key]; if (!d) return
    if (d.sel.has(v)) d.sel.delete(v)
    else { if (!d.multi) d.sel.clear(); d.sel.add(v) }
    ddPaint(key)
  }
  // 标签：展开标签里列出所有已有的标签，点一下挂上，再点取下；「展开标签」那一行显示挂了几个
  function tagPaint() {
    const st = peSt, el = peEl(); if (!st) return
    const box = $('[data-tagl]', el)
    if (box) {
      const E = PE[st.k], all = [...new Set([...(E.allTags ? E.allTags() : []), ...st.tags])]
      box.innerHTML = all.map(n => `<button type="button" class="tg${st.tags.includes(n) ? ' on' : ''}" data-tg="${esc(n)}">${esc(n)}</button>`).join('')
        || '<span class="empty">还没有标签</span>'
    }
    const c = $('[data-tgc]', el); if (c) c.textContent = st.tags.length ? `已挂 ${st.tags.length} 个` : ''
    const v = $('[data-ddv="tags"]', el); if (v) { v.textContent = st.tags.join('、'); v.title = v.textContent }
  }
  function peTagAdd() {
    const st = peSt, i = $('[data-tagn]', peEl()); if (!st || !i) return
    const n = i.value.trim(); if (!n) return
    if (!st.tags.includes(n)) st.tags.push(n)
    i.value = ''; st.dirty = true; tagPaint()
  }
  function pgOff() {
    clearInterval(pgWT); clearTimeout(peTokT); sqStop()
    wpStop(); if (fdLp) { clearTimeout(fdLp.t); fdLp = null }
    wpHold = null; if (wpDrag) dgEnd(false)
    const g = D.getElementById('tsp-ghost'); if (g) g.remove()
    if (peSt) { revoke(peSt.avUrl); revoke(peSt.sqUrl) }
    peSt = null; pgK = ''; pgTF.clear()
  }

  // ==================== 18. 角色：列表和编辑页 ====================
  // ---------- 18.1 读取和操作（用酒馆的接口，卡片里没改的字段保持原样） ----------
  const chars = () => ((ctx() || {}).characters || [])
  const chIdx = av => chars().findIndex(x => x && x.avatar === av)
  const chOf = av => chars().find(x => x && x.avatar === av) || null
  const chFav = ch => !!(ch && (ch.fav === true || ch.fav === 'true' || (ch.data && ch.data.extensions && ch.data.extensions.fav === true)))
  const curChar = () => { const c = ctx(); if (!c || c.groupId) return ''; const ch = c.characters && c.characters[c.characterId]; return ch ? ch.avatar : '' }
  const bigChar = av => '/characters/' + encodeURIComponent(av)
  async function chReload() { const c = ctx(); try { if (c && typeof c.getCharacters === 'function') await c.getCharacters() } catch (e) {} }
  // 酒馆开了「延迟加载角色」时，列表里的角色没有描述，要单独读一次
  async function chFull(av) {
    const ch = chOf(av); if (!ch) return null
    if (!ch.shallow && ch.description !== undefined) return ch
    try { const r = await post('/api/characters/get', { avatar_url: av }); return Object.assign({}, ch, await r.json()) } catch (e) { return ch }
  }
  // 角色标签：用酒馆自带的标签，和酒馆角色列表里的标签同步（首页第 31 章也用）
  const stTags = () => { const c = ctx(); return c && Array.isArray(c.tags) ? c.tags : [] }
  const stMap = () => { const c = ctx(); return (c && c.tagMap) || {} }
  const chTags = av => (stMap()[av] || []).map(id => (stTags().find(t => t.id === id) || {}).name).filter(Boolean)
  function chSetTags(av, names) {
    const c = ctx(); if (!c || !c.tagMap) return
    const tags = stTags()
    c.tagMap[av] = names.map(n => {
      let t = tags.find(x => x.name === n)
      if (!t) { t = { id: uid(), name: n, color: '', color2: '', create_date: Date.now() }; tags.push(t) }
      return t.id
    })
  }
  // 世界书名单（缝预设第 27 章、世界书第 28 章也用）
  function wbNames() {
    try { const l = W.__moliTH.getWorldbookNames(); if (Array.isArray(l) && l.length) return l.slice() } catch (e) {}
    const s = new Set()
    $$('#world_editor_select option, #world_info option').forEach(o => { const t = o.textContent.trim(); if (o.value !== '' && t) s.add(t) })
    return [...s].sort((a, b) => a.localeCompare(b, 'zh'))
  }
  // 附加世界书：存在酒馆世界书设置的 charLore 里，按角色文件名（去掉扩展名）记
  const chFile = av => String(av).replace(/\.[^/.]+$/, '')
  async function chExtra(av) {
    try { const m = await stMod('world-info.js'); const e = (m.world_info.charLore || []).find(x => x.name === chFile(av)); return e ? (e.extraBooks || []).slice() : [] }
    catch (e) { try { const ch = chOf(av); return ((W.__moliTH.getCharWorldbookNames(ch.name) || {}).additional || []).slice() } catch (e2) { return [] } }
  }
  async function chSetExtra(av, list) {
    const m = await stMod('world-info.js'), wi = m.world_info
    if (!Array.isArray(wi.charLore)) wi.charLore = []
    const i = wi.charLore.findIndex(x => x.name === chFile(av))
    if (list.length) { if (i < 0) wi.charLore.push({ name: chFile(av), extraBooks: list.slice() }); else wi.charLore[i].extraBooks = list.slice() }
    else if (i >= 0) wi.charLore.splice(i, 1)
  }
  // 角色和用户的绑定：用酒馆自带的「人设绑定角色」，存在每个用户人设的 connections 里
  const pu = () => (ctx() || {}).powerUserSettings || {}
  function psDesc(av) {
    const p = pu(); if (!p.persona_descriptions) p.persona_descriptions = {}
    return p.persona_descriptions[av] || (p.persona_descriptions[av] = { description: '', position: 0 })
  }
  const psNote = av => String((((pu().persona_descriptions || {})[av]) || {}).title || '')
  const psLinked = (pav, cav) => { const d = (pu().persona_descriptions || {})[pav]; return !!(d && Array.isArray(d.connections) && d.connections.some(x => x.type === 'character' && x.id === cav)) }
  function psLinkChar(cav, set) {
    for (const pav of Object.keys(pu().personas || {})) {
      const want = set.has(pav); if (want === psLinked(pav, cav)) continue
      const d = psDesc(pav), conns = (d.connections || []).filter(x => !(x.type === 'character' && x.id === cav))
      if (want) conns.push({ type: 'character', id: cav })
      d.connections = conns
    }
  }
  // 正在用的角色被改了：把酒馆角色编辑页里的内容也换掉，免得之后被旧内容盖回去
  function chSyncForm(av, st) {
    if (curChar() !== av) return
    const d = $('#description_textarea'), f = $('#firstmessage_textarea')
    if (d) d.value = st.desc; if (f) f.value = st.first
  }
  // 置顶：用酒馆的「收藏」
  async function chPin(av) {
    const ch = chOf(av); if (!ch) return
    const v = !chFav(ch)
    await post('/api/characters/merge-attributes', { avatar: av, fav: v, data: { extensions: { fav: v } } })
    ch.fav = v; if (ch.data && ch.data.extensions) ch.data.extensions.fav = v
  }
  async function chCopy(av) {
    const r = await post('/api/characters/duplicate', { avatar_url: av })
    let nav = ''; try { const j = await r.json(); nav = (j && j.path) || '' } catch (e) {}
    await chReload()
    if (nav) { chSetTags(nav, chTags(av)); ctx().saveSettingsDebounced() }
    toast('已复制', 'success')
  }
  // 删除角色：确认弹窗上可以选要不要一起删聊天记录和世界书，下面列出要删的世界书
  // 别的角色还在用的、全局启用的世界书不会删（见 11.2）
  async function chDel(avs) {
    const list = avs.map(chOf).filter(Boolean); if (!list.length) return false
    const { cand, skip } = wiFilter(list.map(x => x.avatar), [].concat(...list.map(wiBooksOf)))
    const r = await ask({
      title: list.length > 1 ? `删除 ${list.length} 个角色` : '删除角色',
      info: `要删除${list.map(x => `「${x.name}」`).join('、')}。删除后无法恢复。`,
      sws: [{ k: 'chat', zh: '删除聊天记录', on: true }].concat(cand.length || skip.length ? [{ k: 'wi', zh: '删除世界书', on: true }] : []),
      wlBy: 'wi', cap: '绑定的世界书（关掉开关的会保留）', no: '保留',
      items: cand.map(n => ({ n })).concat(skip.map(([n, w]) => ({ n, why: w + '，不删除' }))),
    })
    if (!r) return false
    const c = ctx()
    if (list.some(x => x.avatar === curChar())) { try { await slash('/closechat') } catch (e) {} }
    const fail = []
    for (const ch of list) {
      const idx = chIdx(ch.avatar)
      wiSkip.add(ch.avatar)
      try {
        await post('/api/characters/delete', { avatar_url: ch.avatar, delete_chats: !!r.sw.chat })
        delete stMap()[ch.avatar]
        try { c.eventSource.emit(c.eventTypes.CHARACTER_DELETED, { id: idx, character: ch }) } catch (e) {}
      } catch (e) { wiSkip.delete(ch.avatar); fail.push(ch.name); console.error('[侧边栏] 删除角色失败', e) }
    }
    c.saveSettingsDebounced()
    await chReload()
    if (fail.length) toast('以下角色没能删除：' + fail.join('、'), 'error', { timeOut: 8000 }); else toast('已删除', 'success')
    if (r.sw.wi && r.pick.length) await wiDelList(r.pick)
    later()
    return true
  }

  // ---------- 18.2 角色列表和编辑页 ----------
  // 导出：用酒馆自带的导出接口，下载成 PNG 角色卡（和酒馆角色编辑页里的导出一样）
  async function chExport(av) {
    const ch = chOf(av); if (!ch) return toast('找不到这个角色', 'warning')
    try {
      const r = await post('/api/characters/export', { avatar_url: av, format: 'png' })
      const blob = await r.blob()
      const a = D.createElement('a'), u = W.URL.createObjectURL(blob)
      a.href = u; a.download = String(ch.name || av.replace(/\.[^.]+$/, '')).replace(/[\\/:*?"<>|]/g, '_') + '.png'
      D.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => W.URL.revokeObjectURL(u), 1000)
      toast('已导出「' + ch.name + '」', 'success')
    } catch (e) { toast('导出失败：' + why(e), 'error') }
  }
  PG.char = whoPage({
    title: '角色', ph: '搜索角色名', addT: '新建或导入角色', none: '还没有角色',
    menu: '<button type="button" data-pm="new"><i class="fa-solid fa-user-plus"></i>新建角色</button><button type="button" data-pm="imp"><i class="fa-solid fa-file-import"></i>导入角色</button>',
    items: () => chars().filter(Boolean).map(ch => ({ id: ch.avatar, name: ch.name || ch.avatar, sub: '', tags: chTags(ch.avatar), pin: chFav(ch),
      av: thumb('avatar', ch.avatar), big: bigChar(ch.avatar), find: ch.name || '' })),
    cur: curChar,
    // 大图开关：酒馆自带的角色列表也跟着变（第 10 章）
    grid: () => !!S().cgrid,
    setGrid: v => { S().cgrid = v; save(); applyCgrid() },
    // 标签：用酒馆自带的标签，和酒馆角色列表里的标签同步
    allTags: () => stTags().map(t => t.name).filter(Boolean),
    tagAdd(n) {
      const c = ctx(); if (!c || !Array.isArray(c.tags)) return false
      c.tags.push({ id: uid(), name: n, color: '', color2: '', create_date: Date.now() })
      c.saveSettingsDebounced(); return true
    },
    async tagDel(n) {
      const r = await ask({ title: '删除标签', info: `要删除「${n}」。所有角色上的这个标签都会去掉，酒馆的角色列表里也一样。` })
      if (!r) return false
      const c = ctx(), tags = stTags(), i = tags.findIndex(t => t.name === n); if (i < 0) return true
      const id = tags[i].id; tags.splice(i, 1)
      const m = stMap(); for (const k in m) if (Array.isArray(m[k])) m[k] = m[k].filter(x => x !== id)
      c.saveSettingsDebounced(); toast('已删除标签', 'success')
      return true
    },
    menuClick: k => {
      if (k === 'new') return peOpen('char', null)
      // 导入：用酒馆自带的导入，导入完列表自动刷新
      const b = $('#character_import_button'), f = $('#character_import_file')
      if (b) b.click(); else if (f) f.click(); else return toast('没找到酒馆的导入按钮', 'warning')
      pgWatch()
    },
    use: async av => {
      const i = chIdx(av); if (i < 0) return
      pgClose()
      try { await ctx().selectCharacterById(i) } catch (e) { toast('切换失败', 'error') }
    },
    exp: chExport, pin: chPin, copy: chCopy, del: chDel,
  })
  PE.char = {
    title: st => st.isNew ? '新建角色' : '编辑角色设定',
    allTags: () => stTags().map(t => t.name),
    async load(av) {
      const ch = av ? await chFull(av) : null
      if (av && !ch) { toast('找不到这个角色', 'warning'); return null }
      const d = (ch && ch.data) || {}, main = ch ? priOf(ch) : '', extra = av ? await chExtra(av) : []
      const ps = pu().personas || {}, users = new Set(av ? Object.keys(ps).filter(x => psLinked(x, av)) : [])
      const books = wbNames().map(n => ({ v: n, t: n })), tags = av ? chTags(av) : []
      const first0 = ch ? (ch.first_mes != null ? ch.first_mes : d.first_mes || '') : ''
      const alts = ch && Array.isArray(d.alternate_greetings) ? d.alternate_greetings.map(x => String(x == null ? '' : x)) : []
      return { isNew: !av, name: ch ? ch.name || '' : '', tags, tOn: tags.length > 0,
        desc: ch ? (ch.description != null ? ch.description : d.description || '') : '', first: first0, greets: [first0].concat(alts), gi: 0,
        uOn: users.size > 0, wOn: !!(main || extra.length), avSrc: av ? thumb('avatar', av) : '', big: av ? bigChar(av) : '',
        dd: { users: { multi: true, sel: users, opts: Object.keys(ps).map(x => ({ v: x, t: ps[x] || x, s: psNote(x) })).sort((a, b) => a.t.localeCompare(b.t, 'zh') || a.s.localeCompare(b.s, 'zh')) },
          main: { multi: false, sel: new Set(main ? [main] : []), opts: books },
          extra: { multi: true, sel: new Set(extra), opts: books } } }
    },
    html: st => peHd(st.avSrc) + '<div class="fs">' + peText('姓名', 'name', st.name) + peTagF(st.tOn) +
      peBind('绑定用户', 'uOn', st.uOn, ddHtml('users', true), 'users') +
      peBind('绑定世界书', 'wOn', st.wOn, `<div class="btns"><button type="button" data-pw="main"><i class="fa-solid fa-book"></i>主世界书</button><button type="button" data-pw="extra"><i class="fa-solid fa-book-bookmark"></i>附加世界书</button></div>${ddHtml('main', false)}${ddHtml('extra', false)}`, 'wb') +
      '</div>' + peArea('身份描述', 'desc', st.desc, true) +
      `<div class="btns" data-grnav><button type="button" data-gr="prev">‹ 上一条</button><span data-grn>开场白 ${(st.gi || 0) + 1} / ${(st.greets || [st.first]).length}</span><button type="button" data-gr="next">下一条 ›</button><button type="button" data-gr="add">+ 新增</button><button type="button" data-gr="del">删除本条</button></div>` +
      peArea('开场白', 'first', st.first) +
      (st.isNew ? '' : '<div class="btns"><button type="button" data-ch-exp="1"><i class="fa-solid fa-file-export"></i>导出角色卡 PNG</button></div>'),
    // 世界书那一行的小字：主世界书的名字和附加世界书的数量
    sum(st) {
      const v = $('[data-ddv="wb"]', peEl()); if (!v) return
      const m = [...st.dd.main.sel][0], n = st.dd.extra.sel.size
      v.textContent = (m ? '主：' + m : '无主世界书') + (n ? ` · 附加 ${n} 本` : ''); v.title = v.textContent
    },
    // 点「主世界书」或「附加世界书」：展开对应的下拉栏，另一个收起；再点一次收起
    input(t) {
      const st = peSt; if (!st || !Array.isArray(st.greets)) return
      if (t.dataset && t.dataset.pf === 'first') st.greets[st.gi || 0] = t.value
    },
    async click(t) {
      const st = peSt
      // 导出角色卡：编辑页常显按钮（列表里导出藏在大图长按菜单，她找不到）；有未保存改动先保存再导出
      if (t.closest('[data-ch-exp]')) { if (!st || !st.id) return; if (st.dirty && !(await peSave())) return; return chExport(st.id) }
      const g = t.closest('[data-gr]')
      if (g && st && Array.isArray(st.greets)) {
        st.greets[st.gi || 0] = st.first
        if (g.dataset.gr === 'prev') st.gi = Math.max(0, (st.gi || 0) - 1)
        else if (g.dataset.gr === 'next') st.gi = Math.min(st.greets.length - 1, (st.gi || 0) + 1)
        else if (g.dataset.gr === 'add') { st.greets.push(''); st.gi = st.greets.length - 1; st.dirty = true }
        else if (g.dataset.gr === 'del' && st.greets.length > 1) { st.greets.splice(st.gi || 0, 1); st.gi = Math.min(st.gi || 0, st.greets.length - 1); st.dirty = true }
        st.first = st.greets[st.gi || 0]
        const ta = $('[data-pf="first"]', peEl()); if (ta) ta.value = st.first
        const n = $('[data-grn]', peEl()); if (n) n.textContent = `开场白 ${(st.gi || 0) + 1} / ${st.greets.length}`
        return
      }
      const w = t.closest('[data-pw]'); if (!w) return
      const el = peEl(), k = w.dataset.pw
      for (const x of ['main', 'extra']) {
        const dd = $(`[data-dd="${x}"]`, el), b = $(`[data-pw="${x}"]`, el)
        const op = x === k && !dd.classList.contains('on')
        dd.classList.toggle('on', op); b.classList.toggle('pri', op)
      }
    },
    async save(st) {
      const name = st.name.trim(); if (!name) throw new Error('名字不能为空')
      if (Array.isArray(st.greets) && st.greets.length) { st.greets[st.gi || 0] = st.first; st.first = st.greets[0] }
      const alts = Array.isArray(st.greets) ? st.greets.slice(1) : []
      const main = st.wOn ? [...st.dd.main.sel][0] || '' : ''
      const extra = st.wOn ? [...st.dd.extra.sel].filter(n => n !== main) : []
      let av = st.id
      if (!av) {
        // 新建：没选头像时用酒馆的默认头像
        const fd = new FormData()
        const f = { ch_name: name, description: st.desc, first_mes: st.first, personality: '', scenario: '', mes_example: '', creator_notes: '', system_prompt: '',
          post_history_instructions: '', tags: '', creator: '', character_version: '', talkativeness: '0.5', world: main, fav: 'false' }
        for (const k in f) fd.append(k, f[k])
        if (st.avFile) fd.append('avatar', st.avFile)
        const r = await postForm('/api/characters/create', fd)
        av = (await r.text()).trim().replace(/^"|"$/g, '')
        if (!av) throw new Error('酒馆没有返回新角色的文件名')
        st.id = av; st.isNew = false
        if (alts.length) await post('/api/characters/merge-attributes', { avatar: av, data: { alternate_greetings: alts } })
      } else {
        await post('/api/characters/merge-attributes', { avatar: av, name, description: st.desc, first_mes: st.first,
          data: { name, description: st.desc, first_mes: st.first, alternate_greetings: alts, extensions: { world: main } } })
        if (st.avFile) { const fd = new FormData(); fd.append('avatar_url', av); fd.append('avatar', st.avFile); await postForm('/api/characters/edit-avatar', fd); avBust = Date.now() }
      }
      chSetTags(av, st.tOn ? st.tags : [])
      try { await chSetExtra(av, extra) } catch (e) { toast('附加世界书没能保存：' + why(e), 'warning') }
      psLinkChar(av, st.uOn ? st.dd.users.sel : new Set())
      ctx().saveSettingsDebounced()
      await chReload()
      chSyncForm(av, st)
      later()
    },
  }
  OPEN.char = () => pgOpen('char')

  // ==================== 19. 用户：列表和编辑页 ====================
  // ---------- 19.1 用户人设：读取和操作。备注用酒馆人设的「标题」；标签和置顶由脚本自己记 ----------
  const DEF_AV = '/img/ai4.png'
  const bigUser = av => '/User Avatars/' + encodeURIComponent(av)
  const personas = () => { const p = pu(), ps = p.personas || {}, pd = p.persona_descriptions || {}; return Object.keys(ps).map(av => ({ av, name: ps[av] || av, d: pd[av] || {} })) }
  function uTags() {
    const s = S()
    if (!s.utags || typeof s.utags !== 'object') s.utags = { list: [], map: {} }
    if (!Array.isArray(s.utags.list)) s.utags.list = []
    if (!s.utags.map || typeof s.utags.map !== 'object') s.utags.map = {}
    return s.utags
  }
  const psTags = av => (uTags().map[av] || []).slice()
  function psSetTags(av, names) {
    const u = uTags()
    if (names.length) u.map[av] = names.slice(); else delete u.map[av]
    names.forEach(n => { if (!u.list.includes(n)) u.list.push(n) })
  }
  const psAllTags = () => { const u = uTags(); return [...new Set([...u.list, ...[].concat(...Object.values(u.map))])] }
  // 刷新酒馆自带的用户列表
  async function psRefresh() { try { const m = await stMod('personas.js'); if (typeof m.getUserAvatars === 'function') await m.getUserAvatars(true) } catch (e) {} }
  // 切换用户：先用酒馆自己的函数，不行再点酒馆用户列表里的头像
  async function psUse(av) {
    try {
      const m = await stMod('personas.js')
      if (typeof m.setUserAvatar === 'function') {
        await m.setUserAvatar(av)
        // 切换完核对模块里生效的是不是选中的那个头像文件；同名时只看名字看不出换没换
        if (typeof m.user_avatar === 'string' && m.user_avatar && m.user_avatar !== av) throw new Error('persona switch not applied')
        psCurAv = av; psModAv = av
        return true
      }
    } catch (e) {}
    const el = $(`#user_avatar_block .avatar-container[imgfile="${W.CSS.escape(av)}"]`)
    if (el) { el.click(); psCurAv = av; psModAv = av; return true }
    toast('没能切换用户，请在酒馆的用户设定里切换', 'warning')
    return false
  }
  // 上传头像：file 是文件名，同名会覆盖
  async function psUpload(blob, file) {
    const fd = new FormData(); fd.append('avatar', blob, file); fd.append('overwrite_name', file)
    const r = await postForm('/api/avatars/upload', fd)
    let j = null; try { j = await r.json() } catch (e) {}
    return (j && j.path) || file
  }
  async function psCopy(av) {
    const p = pu(), name = (p.personas || {})[av] || av
    const res = await fetch(bigUser(av), { cache: 'no-cache' })
    if (!res.ok) throw new Error('读不出这个用户的头像')
    const nav = await psUpload(await res.blob(), `${Date.now()}-user.png`)
    p.personas[nav] = name
    const d = Object.assign({}, (p.persona_descriptions || {})[av]); d.connections = []
    d.title = (d.title ? d.title + ' ' : '') + '（副本）'
    psDesc(nav); p.persona_descriptions[nav] = d
    psSetTags(nav, psTags(av))
    save(); await psRefresh()
    toast('已复制', 'success')
  }
  async function psDel(avs) {
    const p = pu()
    await psModSync()
    if (avs.includes(userAvFile())) { toast('正在用的用户不能删除，请先切换到别的用户', 'warning'); return false }
    const r = await ask({ title: avs.length > 1 ? `删除 ${avs.length} 个用户` : '删除用户', info: `要删除${avs.map(av => `「${(p.personas || {})[av] || av}」`).join('、')}的用户设定和头像。删除后无法恢复。`, no: '保留' })
    if (!r) return false
    const fail = [], u = uTags(), pin = S().upin || {}
    for (const av of avs) {
      try { await post('/api/avatars/delete', { avatar: av }) } catch (e) { fail.push((p.personas || {})[av] || av); continue }
      if (p.personas) delete p.personas[av]
      if (p.persona_descriptions) delete p.persona_descriptions[av]
      if (p.default_persona === av) p.default_persona = null
      delete u.map[av]; delete pin[av]
    }
    save(); await psRefresh()
    if (fail.length) toast('以下用户没能删除：' + fail.join('、'), 'error', { timeOut: 8000 }); else toast('已删除', 'success')
    later()
    return true
  }

  // ---------- 19.2 用户列表和编辑页 ----------
  PG.user = whoPage({
    title: '用户', ph: '搜索名字、标签、设定', addT: '新建或导入用户', none: '还没有用户',
    menu: '<button type="button" data-pm="new"><i class="fa-solid fa-user-plus"></i>新建用户</button><button type="button" data-pm="imp"><i class="fa-solid fa-file-import"></i>导入用户</button>',
    items: () => personas().map(p => {
      const tags = psTags(p.av), note = String(p.d.title || '')
      return { id: p.av, name: p.name, sub: note, tags, pin: !!(S().upin || {})[p.av], av: thumb('persona', p.av),
        big: bigUser(p.av), find: [p.name, note, tags.join(' '), p.d.description || ''].join(' ') }
    }),
    cur: userAvFile,
    grid: () => !!S().ugrid,
    setGrid: v => { S().ugrid = v; save() },
    // 标签：只存在本地
    allTags: psAllTags,
    tagAdd: n => { const u = uTags(); if (!u.list.includes(n)) u.list.push(n); save(); return true },
    tagDel: n => {
      const u = uTags(); u.list = u.list.filter(x => x !== n)
      for (const k in u.map) { u.map[k] = (u.map[k] || []).filter(x => x !== n); if (!u.map[k].length) delete u.map[k] }
      save(); return true
    },
    menuClick: k => {
      if (k === 'new') return peOpen('user', null)
      // 导入：用酒馆自带的「恢复人设备份」，选酒馆导出的人设备份 json 文件
      const b = $('#personas_restore'), f = $('#personas_restore_input')
      if (b) b.click(); else if (f) f.click(); else return toast('没找到酒馆的人设备份恢复按钮', 'warning')
      pgWatch()
    },
    use: async av => { pgClose(); if (await psUse(av)) { avBust = Date.now(); later() } },
    pin: av => { const s = S(); s.upin = Object.assign({}, s.upin); if (s.upin[av]) delete s.upin[av]; else s.upin[av] = 1; save() },
    copy: psCopy, del: psDel,
  })
  PE.user = {
    title: st => st.isNew ? '新建用户' : '编辑用户设定',
    allTags: psAllTags,
    async load(av) {
      const p = pu(), ps = p.personas || {}
      if (av && !(av in ps)) { toast('找不到这个用户', 'warning'); return null }
      const d = av ? (p.persona_descriptions || {})[av] || {} : {}
      const linked = new Set(av ? (d.connections || []).filter(x => x.type === 'character').map(x => x.id) : [])
      const tags = av ? psTags(av) : []
      return { isNew: !av, name: av ? ps[av] || '' : '', note: String(d.title || ''), tags, tOn: tags.length > 0, desc: d.description || '',
        avSrc: av ? thumb('persona', av) : '', big: av ? bigUser(av) : '', cOn: linked.size > 0, wOn: !!d.lorebook,
        dd: { chars: { multi: true, sel: linked, opts: chars().filter(Boolean).map(ch => ({ v: ch.avatar, t: ch.name || ch.avatar })).sort((a, b) => a.t.localeCompare(b.t, 'zh')) },
          book: { multi: false, sel: new Set(d.lorebook ? [d.lorebook] : []), opts: wbNames().map(n => ({ v: n, t: n })) } } }
    },
    html: st => peHd(st.avSrc) + '<div class="fs">' + peText('姓名', 'name', st.name) + peText('备注', 'note', st.note, '名字相同时按备注排序') + peTagF(st.tOn) +
      peBind('绑定角色', 'cOn', st.cOn, ddHtml('chars', true), 'chars') +
      peBind('绑定世界书', 'wOn', st.wOn, ddHtml('book', true), 'book') +
      '</div>' + peArea('身份描述', 'desc', st.desc, true),
    async save(st) {
      const name = st.name.trim(); if (!name) throw new Error('名字不能为空')
      let av = st.id
      if (!av) {
        // 新建：没选头像时用酒馆的默认头像
        let blob = st.avFile
        if (!blob) { const r = await fetch(DEF_AV); if (!r.ok) throw new Error('读不出默认头像，请先选一张头像'); blob = await r.blob() }
        av = await psUpload(blob, `${Date.now()}-user.png`)
        st.id = av; st.isNew = false
      } else if (st.avFile) { await psUpload(st.avFile, av); avBust = Date.now() }
      const p = pu(); if (!p.personas) p.personas = {}
      p.personas[av] = name
      const d = psDesc(av)
      d.description = st.desc
      d.title = String(st.note || '').trim()
      d.lorebook = st.wOn ? [...st.dd.book.sel][0] || '' : ''
      // 只换掉绑定角色的部分，绑定群聊的保留
      const conns = (d.connections || []).filter(x => x.type !== 'character')
      if (st.cOn) st.dd.chars.sel.forEach(id => conns.push({ type: 'character', id }))
      d.connections = conns
      psSetTags(av, st.tOn ? st.tags : [])
      save()
      // 正在用的用户：重新载入一次，名字和描述马上生效
      if (av === userAvFile()) await psUse(av)
      await psRefresh(); later()
    },
  }
  OPEN.user = () => pgOpen('user')

  // ==================== 20. API：列表和编辑页 ====================
  // ---------- 20.1 数据：配置下面挂模型，每个模型一个标签；旧「API 快切」的方案第一次运行时搬过来（旧数据不删） ----------
  // S().api = { list: [{ id, name, src, url, secretId, models: [{ id, name, tag }] }], tags: [...], cur: { c, m } }
  // 模型的 tag 不是字符串时，按模型名自动匹配；是字符串时，用你在编辑页里选的（空字符串表示不要标签）
  const AP_TAGS = ['claude', 'gemini', '国模']
  const AP_SRC = [['custom', '自定义（兼容 OpenAI）'], ['openai', 'OpenAI'], ['claude', 'Claude'], ['makersuite', 'Google AI Studio'], ['vertexai', 'Vertex AI'], ['openrouter', 'OpenRouter'],
    ['deepseek', 'DeepSeek'], ['mistralai', 'MistralAI'], ['xai', 'xAI'], ['groq', 'Groq'], ['cohere', 'Cohere'], ['moonshot', 'Moonshot'], ['zai', 'Z.AI'], ['siliconflow', 'SiliconFlow'], ['minimax', 'MiniMax']]
  const srcName = k => (AP_SRC.find(x => x[0] === k) || [k, k])[1]
  const apHost = u => { try { return new W.URL(u).host } catch (e) { return String(u || '').replace(/^https?:\/\//, '').split('/')[0] } }
  // 模型名在从右往左显示的格子里，两边加标记，免得标点跑到另一头
  const rtl = s => '&lrm;' + esc(s) + '&lrm;'
  // 「国模」不会出现在模型名里，用关键词匹配；其他标签按名字匹配，不区分大小写
  const CN_RE = /deepseek|qwen|qwq|glm|kimi|doubao|moonshot|minimax|abab|ernie|hunyuan|baichuan|zhipu|step-|yi-|spark|internlm/
  function tagHit(tag, model) {
    const m = String(model || '').toLowerCase(), t = String(tag || '').toLowerCase().trim()
    if (!t) return false
    return t === '国模' ? CN_RE.test(m) : m.includes(t)
  }
  function apMigrate(a) {
    const e = (ctx() || {}).extensionSettings || {}
    const old = (e.tsAqs && Array.isArray(e.tsAqs.list) && e.tsAqs.list) || (e.tsSide && e.tsSide.aqs && Array.isArray(e.tsSide.aqs.list) && e.tsSide.aqs.list) || []
    const map = new Map()
    for (const x of old) {
      if (!x || !x.src || !x.model) continue
      const key = [x.src, x.url || '', x.secretId || ''].join('|')
      let g = map.get(key)
      if (!g) {
        let nm = String(x.name || '').trim()
        if (nm.endsWith(x.model)) nm = nm.slice(0, -x.model.length).replace(/[\s/]+$/, '')
        g = { id: uid(), name: nm || (x.url ? apHost(x.url) : srcName(x.src)), src: x.src, url: x.url || '', secretId: x.secretId || '', models: [], ts: x.ts || Date.now() }
        map.set(key, g)
      }
      if (!g.models.some(m => m.name === x.model)) g.models.push({ id: uid(), name: x.model, tag: null })
    }
    a.list = [...map.values()]
  }
  function apData() {
    const s = S()
    if (!s.api || typeof s.api !== 'object') {
      s.api = { list: [], tags: AP_TAGS.slice() }
      try { apMigrate(s.api) } catch (e) { console.warn('[侧边栏] 搬旧方案失败', e) }
      if (s.api.list.length) toast(`已把「API 快切」里的方案搬到 API 页：${s.api.list.length} 个配置`, 'info', { timeOut: 8000 })
      save()
    }
    const a = s.api
    if (!Array.isArray(a.list)) a.list = []
    if (!Array.isArray(a.tags)) a.tags = AP_TAGS.slice()
    // 更早的版本存的是标签数组：取第一个，改成单个标签
    a.list.forEach(c => { if (!Array.isArray(c.models)) c.models = []; c.models.forEach(m => { if (Array.isArray(m.tags)) { m.tag = m.tags[0] || ''; delete m.tags } }) })
    return a
  }
  const mTag = m => { const all = apData().tags; return typeof m.tag === 'string' ? (all.includes(m.tag) ? m.tag : '') : (all.find(t => tagHit(t, m.name)) || '') }

  // ---------- 20.2 当前连接、切换、密钥（密钥存进酒馆的密钥库，配置里只记编号） ----------
  const apModelKey = src => src === 'custom' ? 'custom_model' : src === 'makersuite' ? 'google_model' : src + '_model'
  const apModelSel = src => src === 'custom' ? '#custom_model_id' : src === 'makersuite' ? '#model_google_select' : '#model_' + src + '_select'
  // 当前连接：平台、模型、地址（自定义平台是接口地址，其他平台是反向代理地址）
  function apNow() {
    const c = ctx(); if (!c || c.mainApi !== 'openai') return { src: '', model: '', url: '' }
    const s = c.chatCompletionSettings || {}
    const src = String(s.chat_completion_source || ($('#chat_completion_source') || {}).value || '').trim()
    let model = ''
    try { if (typeof c.getChatCompletionModel === 'function') model = c.getChatCompletionModel() || '' } catch (e) {}
    if (!model) model = s[apModelKey(src)] || ($(apModelSel(src)) || {}).value || ''
    const url = String(src === 'custom' ? (s.custom_url || ($('#custom_api_url_text') || {}).value || '') : (s.reverse_proxy || '')).trim()
    return { src, model: String(model).trim(), url }
  }
  // 当前连接对应的配置：平台和地址都对得上；有好几个时，优先选含有当前模型的（侧边栏第 4.2 节也用）
  function apCur() {
    const n = apNow(); if (!n.src) return null
    const d = apData(), hit = d.list.filter(c => c.src === n.src && (c.url || '') === n.url)
    return hit.find(c => c.models.some(m => m.name === n.model)) || hit.find(c => c.id === (d.cur || {}).c) || hit[0] || null
  }
  function apSet(sel, val, ev) {
    const el = $(sel); if (!el) return false
    if (el.tagName === 'SELECT' && val && ![...el.options].some(o => o.value === val)) { const o = D.createElement('option'); o.value = val; o.textContent = val; el.appendChild(o) }
    el.value = val; trig(el, ev || 'change')
    return true
  }
  const secKey = src => 'api_key_' + src
  // 只读密钥编号，不读原文
  async function secId(src) {
    try { const r = await slash('/secret-id key=' + secKey(src) + ' quiet=true'); const v = String(r && r.pipe || '').trim(); return /^[\w-]{4,}$/.test(v) ? v : '' }
    catch (e) { return '' }
  }
  async function secUse(src, id) { if (id) { try { await slash('/secret-id key=' + secKey(src) + ' quiet=true ' + id) } catch (e) {} } }
  // 存一把新密钥：编号先从酒馆的返回结果里拿，拿不到再读现在在用的那把；拿到后马上设成这个平台在用的密钥
  // 拿不到编号时返回空，不退回配置里记着的旧编号（以前就是因为退回旧编号，一直用第一次填错的那把）
  async function secWrite(src, value, label) {
    const r = await post('/api/secrets/write', { key: secKey(src), value, label: label || src })
    let id = ''
    try { const t = await r.text(), j = t ? JSON.parse(t) : null; id = String((j && (j.id || (j.data && j.data.id))) || '') } catch (e) {}
    if (!/^[\w-]{4,}$/.test(id)) id = await secId(src)
    if (id) await secUse(src, id)
    return id
  }
  // 切换：页面不关，不弹提示；连好后列表里的高亮跟着换（later → pgMark）
  async function apUse(c, m) {
    try {
      if (($('#main_api') || {}).value !== 'openai') { apSet('#main_api', 'openai'); await wait(200) }
      if (($('#chat_completion_source') || {}).value !== c.src) { apSet('#chat_completion_source', c.src); await wait(300) }
      if (c.src === 'custom') apSet('#custom_api_url_text', c.url || '', 'input')
      else if ($('#openai_reverse_proxy')) apSet('#openai_reverse_proxy', c.url || '', 'input')
      apSet(apModelSel(c.src), m.name, c.src === 'custom' ? 'input' : 'change')
      await secUse(c.src, c.secretId)
      await wait(150)
      const b = $('#api_button_openai'); if (b) b.click()
      apData().cur = { c: c.id, m: m.id }; save()
    } catch (e) { toast('切换失败：' + why(e), 'error') }
    later()
  }

  // ---------- 20.3 API 列表：搜索、拖动排序、标签筛选和管理、多选删除模型、加号 ----------
  // apF 是正在筛选的标签（命中任意一个就显示），apOpen 是展开的配置，apTM 是标签管理栏开没开；都只记在这次打开期间
  const apF = new Set(), apOpen = {}
  let apTM = false
  const apNarrow = () => !!pgQ.trim() || apF.size > 0
  function apTagAdd(n) {
    n = String(n || '').trim(); if (!n) return
    const d = apData(); if (d.tags.includes(n)) return toast('已经有这个标签了', 'info')
    d.tags.push(n); save(); pgTagbar(); pgList()
    const i = $('[data-tnew]', pgEl()); if (i) i.focus()
  }
  // 删掉的标签从模型上一起去掉，这些模型改回按名字自动匹配
  function apTagDel(n) {
    const d = apData()
    d.tags = d.tags.filter(t => t !== n)
    d.list.forEach(c => c.models.forEach(m => { if (m.tag === n) m.tag = null }))
    apF.delete(n); save(); pgTagbar(); pgList()
  }
  // 多选删除：删的是单个模型，确认弹窗上逐条列出，关掉开关的保留
  async function apDelModels(ids) {
    const d = apData(), label = x => x.c.name + ' / ' + x.m.name
    const pick = ids.map(id => {
      const [ci, mi] = id.split('::'), c = d.list.find(x => x.id === ci), m = c && c.models.find(x => x.id === mi)
      return c && m ? { c, m } : null
    }).filter(Boolean)
    if (!pick.length) return false
    const r = await ask({ title: `删除 ${pick.length} 个模型`, info: '只从 API 页里移除这些模型，不影响酒馆的设置和密钥。', items: pick.map(x => ({ n: label(x) })), no: '保留' })
    if (!r) return false
    const keep = new Set(r.pick)
    pick.forEach(x => { if (keep.has(label(x))) x.c.models = x.c.models.filter(m => m !== x.m) })
    save(); toast('已删除', 'success'); later()
    return true
  }
  function apCurId() {
    const c = apCur(), n = apNow(); if (!c) return ''
    const m = c.models.find(x => x.name === n.model)
    return m ? c.id + '::' + m.id : ''
  }
  PG.api = {
    title: 'API', cur: apCurId,
    sig: () => { const d = apData(); return d.list.map(c => c.id + ':' + c.name + ':' + c.models.map(m => m.name + '#' + mTag(m)).join(',')).join('|') + '|' + d.tags.join(',') },
    bar: () => `<input type="search" class="fi" placeholder="搜索配置名、模型名" value="${esc(pgQ)}">
      <button type="button" class="ib${pgMulti ? ' on' : ''}" data-pa="multi" title="多选"><i class="fa-solid fa-list-check"></i></button>
      <button type="button" class="ib del bad" data-pa="mdel" title="删除选中的模型"><i class="fa-solid fa-trash-can"></i></button>
      <button type="button" class="ib add" data-pa="add" title="新建配置"><i class="fa-solid fa-plus"></i></button>`,
    // 搜索栏下方的标签栏：点标签筛选；点最右边的标签图标，下面展开输入框，标签右边出现 ×
    tagbar: () => {
      const d = apData()
      const chips = d.tags.map(t => `<button type="button" class="tg${apF.has(t) ? ' on' : ''}" data-tf="${esc(t)}"><span class="t">${esc(t)}</span>${apTM ? `<span class="x" data-tx="${esc(t)}" title="删除"><i class="fa-solid fa-xmark"></i></span>` : ''}</button>`).join('')
        || '<span class="empty" style="padding:0">还没有标签</span>'
      return `<div class="trow"><div class="chips">${chips}</div>
        <button type="button" class="ib${apTM ? ' on' : ''}" data-pa="tag" title="添加和删除标签"><i class="fa-solid fa-tags"></i></button></div>
        ${apTM ? `<div class="tbox"><input type="text" class="fi" data-tnew placeholder="输入标签名，回车添加"><button type="button" class="ib add" data-tadd="1" title="添加"><i class="fa-solid fa-plus"></i></button></div>
        <div class="note">标签按模型名自动匹配，不区分大小写；「国模」按 deepseek、qwen、glm、kimi 等关键词匹配</div>` : ''}`
    },
    list() {
      const d = apData(), q = pgQ.trim().toLowerCase(), cur = apCurId(), narrow = apNarrow()
      if (!d.list.length) return '<div class="empty">还没有 API 配置。点加号新建一个。</div>'
      const out = []
      for (const c of d.list) {
        const nameHit = !!q && c.name.toLowerCase().includes(q)
        const ms = c.models.filter(m => (!q || nameHit || m.name.toLowerCase().includes(q)) && (!apF.size || apF.has(mTag(m))))
        if (narrow && !ms.length) continue
        const op = narrow || !!apOpen[c.id]
        const rows = ms.map(m => {
          const id = c.id + '::' + m.id, tg = mTag(m)
          return `<div class="mrow${id === cur ? ' cur' : ''}" data-id="${esc(id)}"><span class="ck${pgSel.has(id) ? ' on' : ''}"><i class="fa-solid fa-check"></i></span>
            <span class="nm" title="${esc(m.name)}">${rtl(m.name)}</span>${tg ? `<span class="chip">${esc(tg)}</span>` : ''}</div>`
        }).join('') || '<div class="empty">这个配置还没有模型，点铅笔添加</div>'
        out.push(`<div class="cfg" data-cfg="${esc(c.id)}">
          <div class="grp${op ? ' op' : ''}"><span class="grip" data-grip="1" title="按住拖动排序"><i class="fa-solid fa-grip-lines"></i></span>
            <div class="txt"><span class="nm" title="${esc(c.name)}">${esc(c.name)}</span><span class="sm">${esc(srcName(c.src))}${c.url ? ' · ' + esc(apHost(c.url)) : ''}</span></div>
            <button type="button" class="ab" data-ra="edit" title="编辑"><i class="fa-solid fa-pencil"></i></button><i class="fa-solid fa-chevron-right ch"></i></div>
          <div class="subl">${rows}</div></div>`)
      }
      return out.length ? out.join('') : '<div class="empty">没有符合的模型</div>'
    },
    async click(t) {
      const a = t.closest('[data-pa]')
      if (a) {
        const k = a.dataset.pa
        if (k === 'multi') { pgMulti = !pgMulti; pgSel.clear(); pgBar(); return pgList() }
        if (k === 'add') return peOpen('api', null)
        if (k === 'tag') { apTM = !apTM; pgTagbar(); if (apTM) { const i = $('[data-tnew]', pgEl()); if (i) i.focus() } return }
        if (k === 'mdel') {
          if (!pgSel.size) return toast('先勾选要删除的模型', 'info')
          if (await apDelModels([...pgSel])) { pgMulti = false; pgSel.clear(); pgBar() }
          return pgList()
        }
        return
      }
      // 标签右边的 ×：删除这个标签（要放在筛选前面判断）
      const tx0 = t.closest('[data-tx]'); if (tx0) return apTagDel(tx0.dataset.tx)
      if (t.closest('[data-tadd]')) { const i = $('[data-tnew]', pgEl()); return apTagAdd(i && i.value) }
      const tf = t.closest('[data-tf]')
      if (tf) { const n = tf.dataset.tf; if (apF.has(n)) apF.delete(n); else apF.add(n); pgTagbar(); return pgList() }
      if (t.closest('[data-grip]')) return
      const g = t.closest('.grp')
      if (g) {
        const id = g.closest('[data-cfg]').dataset.cfg
        if (t.closest('[data-ra="edit"]')) return peOpen('api', id)
        if (apNarrow()) return   // 搜索或筛选时全部展开
        apOpen[id] = apOpen[id] ? 0 : 1; g.classList.toggle('op', !!apOpen[id]); return
      }
      const row = t.closest('.mrow[data-id]'); if (!row) return
      const id = row.dataset.id
      if (pgMulti) {
        if (pgSel.has(id)) pgSel.delete(id); else pgSel.add(id)
        const ck = $('.ck', row); if (ck) ck.classList.toggle('on', pgSel.has(id))
        return
      }
      const [ci, mi] = id.split('::'), c = apData().list.find(x => x.id === ci), m = c && c.models.find(x => x.id === mi)
      if (c && m) return apUse(c, m)
    },
    // 新标签：回车添加
    input(t, e) { if (t.matches('[data-tnew]') && e.type === 'change') apTagAdd(t.value) },
    // 按住三道横线上下拖动配置；搜索或筛选时不能拖
    down(e) {
      const g = e.target.closest && e.target.closest('[data-grip]'); if (!g || apNarrow()) return
      const it = g.closest('.cfg'); if (!it) return
      dragBegin(e, it, {
        rows: () => $$('.cfg', pgEl()),
        done() { const ids = $$('.cfg', pgEl()).map(x => x.dataset.cfg), d = apData(); d.list.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)); save() },
      })
    },
  }

  // ---------- 20.4 编辑页：配置名称、模型平台、接口地址、密钥、模型下拉框（点开自动读取模型）、已选模型 ----------
  // st.mt[模型名] 是手动选的标签（空字符串表示不要标签）；没有记录时按模型名自动匹配
  const apTagOf = (st, n) => { const all = apData().tags; return n in st.mt ? (all.includes(st.mt[n]) ? st.mt[n] : '') : (all.find(t => tagHit(t, n)) || '') }
  // 正在编辑的是不是现在连着的那个配置：是的话，读模型、保存后都直接用新密钥，不换回原来的
  const apIsCur = st => { const c = st.id && apCur(); return !!c && c.id === st.id }
  // 平台、地址、密钥都没变时，再点开下拉框不重复读取
  const apSig = st => [st.src, String(st.url || '').trim(), st.secretId || ''].join('|')
  // 读取模型：用填的地址和密钥连接一次，把读到的模型放进下拉框
  // 编辑的不是现在连着的配置时，读完把这个平台原来在用的密钥换回去，不影响当前的聊天
  async function apFetch(st) {
    if (st.fetching) return
    const src = st.src, url = String(st.url || '').trim(), el = peEl()
    if (src === 'custom' && !url) return toast('先填写 API 接口地址', 'warning')
    st.fetching = true
    const box = $('[data-ddl="models"]', el); if (box) box.innerHTML = '<div class="empty"><i class="fa-solid fa-spinner fa-spin"></i> 正在读取模型…</div>'
    const prev = await secId(src), keep = apIsCur(st)
    let ok = false
    try {
      if (String(st.key || '').trim()) {
        st.secretId = await secWrite(src, st.key.trim(), st.name || srcName(src))
        st.key = ''; st.dirty = true
        const k = $('[data-pf="key"]', el); if (k) { k.value = ''; k.placeholder = '已保存，不显示；要更换就重新填写' }
      } else await secUse(src, st.secretId)
      const r = await post('/api/backends/chat-completions/status', { chat_completion_source: src, custom_url: src === 'custom' ? url : '', reverse_proxy: src === 'custom' ? '' : url, proxy_password: '' })
      const j = await r.json()
      if (j && j.error) throw new Error(typeof j.error === 'string' ? j.error : (j.message || '接口返回错误，检查地址和密钥'))
      const arr = (Array.isArray(j) ? j : (j && (j.data || j.models)) || []).map(x => typeof x === 'string' ? x : x && (x.id || x.name)).filter(Boolean).map(String)
      if (!arr.length) throw new Error('接口没有返回模型')
      const d = st.dd.models
      d.opts = [...new Set([...arr, ...d.sel])].map(v => ({ v, t: v }))
      st.fsig = apSig(st); ok = true
      toast(`读到 ${arr.length} 个模型，勾选要加进这个配置的`, 'success')
    } catch (e) { toast('读取模型失败：' + why(e), 'error', { timeOut: 8000 }) }
    finally {
      if (!keep && prev && prev !== st.secretId) await secUse(src, prev)
      st.fetching = false
      if (peSt === st) ddPaint('models')
    }
    return ok
  }
  async function apDelCfg(st) {
    const d = apData(), c = d.list.find(x => x.id === st.id); if (!c) return
    const r = await ask({ title: '删除配置', info: `要删除「${c.name}」和它下面的 ${c.models.length} 个模型。酒馆密钥库里的密钥不会删除。`, no: '保留' })
    if (!r) return
    d.list = d.list.filter(x => x !== c); save()
    st.dirty = false; peHide(); later()
    toast('已删除', 'success')
  }
  PE.api = {
    title: st => st.isNew ? '新建 API 链接' : '编辑 API 链接',
    async load(id) {
      const d = apData(), c = id ? d.list.find(x => x.id === id) : null
      if (id && !c) { toast('找不到这个配置', 'warning'); return null }
      const n = apNow(), src = c ? c.src : (n.src || 'custom'), models = c ? c.models.map(m => m.name) : []
      const mt = {}; if (c) c.models.forEach(m => { if (typeof m.tag === 'string') mt[m.name] = m.tag })
      return { isNew: !c, name: c ? c.name : '', src, url: c ? c.url || '' : (n.src === src ? n.url : ''), key: '', secretId: c ? c.secretId || '' : '', mt, mtOpen: '', fsig: '',
        dd: { models: { multi: true, sel: new Set(models), opts: models.map(v => ({ v, t: v })) } } }
    },
    html: st => '<div class="fs">' + peText('配置名称', 'name', st.name) +
      `<label class="fr"><span class="fl">模型平台</span><select class="fi" data-pf="src">${AP_SRC.map(([k, zh]) => `<option value="${k}"${k === st.src ? ' selected' : ''}>${esc(zh)}</option>`).join('')}</select></label>` +
      peText('接口地址', 'url', st.url, '自定义平台必填；其他平台留空用官方地址') +
      `<label class="fr"><span class="fl">API 密钥</span><input type="password" class="fi" data-pf="key" value="" autocomplete="off" placeholder="${st.secretId ? '已保存，不显示；要更换就重新填写' : '填写密钥'}"></label></div>` +
      `<div class="fld"><button type="button" class="ddb" data-ddt="1"><span>模型下拉框（点开自动读取模型）</span><i class="fa-solid fa-chevron-down"></i></button>${ddHtml('models', false)}
        <div class="ms" data-ms></div></div>` +
      (st.isNew ? '' : '<div class="btns"><button type="button" class="bad" data-pdel="1"><i class="fa-solid fa-trash-can"></i>删除这个配置</button></div>'),
    // 已选模型：每行是模型名、标签图标（显示当前标签）、删除图标；点标签图标在下面展开标签，单选
    sum(st) {
      const box = $('[data-ms]', peEl()); if (!box) return
      const sel = [...st.dd.models.sel], all = apData().tags
      box.innerHTML = sel.length ? sel.map(n => {
        const tg = apTagOf(st, n), op = st.mtOpen === n
        const chips = op ? `<div class="mt chips">${all.map(t => `<button type="button" class="tg${t === tg ? ' on' : ''}" data-mt="${esc(n)}" data-tn="${esc(t)}">${esc(t)}</button>`).join('')}
          <button type="button" class="tg${n in st.mt && !st.mt[n] ? ' on' : ''}" data-mt="${esc(n)}" data-tn="" data-none="1">无</button>
          <button type="button" class="tg${!(n in st.mt) ? ' on' : ''}" data-mt="${esc(n)}" data-auto="1">自动</button></div>` : ''
        return `<div class="mi"><span class="t" title="${esc(n)}">${rtl(n)}</span>
          <button type="button" class="ib${op ? ' on' : ''}" data-mtg="${esc(n)}" title="标签"><i class="fa-solid fa-tag"></i><span>${esc(tg || '无')}</span></button>
          <button type="button" class="ib bad" data-mdel="${esc(n)}" title="删除"><i class="fa-solid fa-xmark"></i></button></div>${chips}`
      }).join('') : '<div class="empty">还没有选模型。点开上面的模型下拉框，会自动读取模型，再勾选要的。</div>'
    },
    click(t) {
      const st = peSt; if (!st) return
      if (t.closest('[data-pdel]')) return apDelCfg(st)
      // 点开模型下拉框：填了新密钥，或者平台、地址、密钥变过，就重新读取模型
      if (t.closest('[data-ddt]')) {
        const dd = $('[data-dd="models"]', peEl()); if (!dd) return
        const op = !dd.classList.contains('on'); dd.classList.toggle('on', op)
        if (op && (String(st.key || '').trim() || st.fsig !== apSig(st))) apFetch(st)
        return
      }
      const del = t.closest('[data-mdel]')
      if (del) { st.dd.models.sel.delete(del.dataset.mdel); st.dirty = true; return ddPaint('models') }
      const tg = t.closest('[data-mtg]')
      if (tg) { st.mtOpen = st.mtOpen === tg.dataset.mtg ? '' : tg.dataset.mtg; return PE.api.sum(st) }
      const mt = t.closest('[data-mt]')
      if (mt) {
        const n = mt.dataset.mt
        if (mt.dataset.auto) delete st.mt[n]; else st.mt[n] = mt.dataset.none ? '' : mt.dataset.tn
        st.dirty = true; st.mtOpen = ''; PE.api.sum(st)
      }
    },
    async save(st) {
      const d = apData(), src = st.src, url = String(st.url || '').trim()
      if (src === 'custom' && !url) throw new Error('自定义平台要填写接口地址')
      const name = String(st.name || '').trim() || (url ? apHost(url) : srcName(src))
      const keep = apIsCur(st)
      // 填了新密钥还没读取模型：保存时存进密钥库；编辑的不是现在连着的配置时，再把这个平台原来在用的密钥换回去
      let fresh = false
      if (String(st.key || '').trim()) {
        const prev = await secId(src)
        st.secretId = await secWrite(src, st.key.trim(), name)
        st.key = ''; fresh = true
        if (!keep && prev && prev !== st.secretId) await secUse(src, prev)
      }
      let c = st.id ? d.list.find(x => x.id === st.id) : null
      const old = c ? c.models : [], oldSec = c ? c.secretId || '' : ''
      const models = [...st.dd.models.sel].map(n => { const o = old.find(m => m.name === n); return { id: o ? o.id : uid(), name: n, tag: n in st.mt ? st.mt[n] : null } })
      if (!c) { c = { id: uid() }; d.list.unshift(c); st.id = c.id; st.isNew = false; apOpen[c.id] = 1 }
      Object.assign(c, { name, src, url, secretId: st.secretId || '', models, ts: Date.now() })
      st.name = name
      save()
      // 现在连着的就是这个配置，而且换了密钥：用新密钥重新连接一次
      if (keep && (fresh || oldSec !== (st.secretId || ''))) {
        await secUse(src, st.secretId)
        await wait(150)
        const b = $('#api_button_openai'); if (b) b.click()
      }
      later()
    },
  }
  OPEN.api = () => pgOpen('api')

  // ==================== 21. 格式、主题、背景、扩展共用的页面（#tsk），以及格式页 ====================
  // ---------- 21.1 页面：同一个页面换内容；TK 里登记每一种 ----------
  // TK[k]：title 标题；lite 有没有布局切换；bar 要不要顶部的搜索栏；render(el) 画内容；click(t, e)；input(t, e)；down(e) 按下（拖动用）；leave() 关掉前
  const TK = {}
  let tkCur = '', tkWT = 0
  // 布局切换开关的两个名字：左边是酒馆原来的设置内容，右边是新布局
  const TK_SEG = { fmt: ['高级格式', '简化格式'], theme: ['用户设置', '美化设置'] }
  // true 是新布局（主题页的两块列表、格式页只留推理），false 是酒馆原来的设置内容；都默认新布局，手动切过的记住上次的选择
  const tkLite = k => { const v = P2().lite[k]; return typeof v === 'boolean' ? v : true }
  const tkEl = () => layer('tsk', '', el => {
    el.addEventListener('click', e => {
      const l = e.target.closest && e.target.closest('[data-seg]'); if (l) return tkFlip(l)
      const p = TK[tkCur]; if (p && p.click) safe(p.click)(e.target, e)
    })
    for (const t of ['input', 'change']) el.addEventListener(t, e => { const p = TK[tkCur]; if (p && p.input && !e.target.closest('.nat')) p.input(e.target, e) })
    el.addEventListener('focusout', e => { if (e.target.matches && e.target.matches('.fi.ren')) renOk(e.target) })
    el.addEventListener('pointerdown', e => { const p = TK[tkCur]; if (p && p.down) p.down(e) })
  })
  // 搬进来的酒馆内容原样搬回去；格式页简化时加的隐藏标记去掉
  function tkLeave() {
    clearInterval(tkWT)
    giveBack('tsk')
    $$('.tsk-lh').forEach(x => x.classList.remove('tsk-lh'))
  }
  // 先把页面推出来，再画内容：内容出错时页面照样打开，并提示出错的原因
  function tkOpen(k) {
    const p = TK[k]; if (!p) return
    const el = tkEl()
    tkLeave(); tkCur = k
    el.className = 'tsw' + (p.lite && tkLite(k) ? ' lite' : '')
    el.dataset.k = k
    const sg = p.lite && TK_SEG[k]
    el.innerHTML = (sg ? hdSeg(sg[0], sg[1], tkLite(k) ? 1 : 0) : hd(p.title)) + (p.bar ? '<div class="tb"></div><div class="mn btns"></div>' : '') + '<div class="bd"></div>' + FD
    lyOpen(el, tkBack)
    const bad = e => { console.error('[侧边栏]', e); toast('「' + p.title + '」出错：' + why(e), 'error', { timeOut: 0, extendedTimeOut: 0 }) }
    try { Promise.resolve(p.render(el)).catch(bad) } catch (e) { bad(e) }
    $('.bd', el).scrollTop = 0
  }
  async function tkBack() {
    const el = tkEl(), p = TK[tkCur]
    if (p && p.leave && (await p.leave()) === false) return
    lyClose(el, () => { if (!lyOn(el)) { tkLeave(); el.innerHTML = ''; tkCur = '' } })
  }
  // 点标题的切换开关：每个页面单独记；主题色的底滑到另一边，内容左右滑动换成另一种布局
  function tkFlip(seg) {
    const k = tkCur, v = !tkLite(k), el = tkEl()
    P2().lite[k] = v; save()
    seg.dataset.i = v ? '1' : '0'
    slide($('.bd', el), v, () => { if (tkCur === k) el.classList.toggle('lite', v) })
  }

  // ---------- 21.2 格式页：酒馆的高级格式化设置搬进来；转换后只留「推理」那一块 ----------
  // 从「自动解析推理」的开关往上找，找到带「推理」标题的那一块，其余全部标成隐藏
  function prune(node, keep) {
    for (const ch of [...node.children]) {
      if (ch === keep) continue
      if (ch.contains(keep)) prune(ch, keep); else ch.classList.add('tsk-lh')
    }
  }
  function fmtLite(host) {
    const a = $('#reasoning_auto_parse', host); if (!a) return false
    const head = el => { const h = el.querySelector('h3,h4,h5,.standoutHeader,.inline-drawer-header'); return h ? h.textContent : '' }
    let k = a
    while (k.parentElement && k.parentElement !== host && !/推理|Reasoning/i.test(head(k))) k = k.parentElement
    prune(host, k)
    return true
  }
  TK.fmt = {
    title: '高级格式化设置', lite: true,
    render(el) {
      const body = $('.bd', el), af = $('#AdvancedFormatting')
      if (!af) { body.innerHTML = '<div class="empty">没找到酒馆的高级格式化设置</div>'; return }
      body.innerHTML = '<div class="empty tsk-lnote" hidden></div><div class="nat" data-nat></div>'
      const nat = $('[data-nat]', body)
      ;[...af.children].forEach(ch => take(ch, nat, 'tsk'))
      if (!fmtLite(nat)) { const n = $('.tsk-lnote', body); n.hidden = false; n.textContent = '没找到「推理」设置，这里显示全部内容' }
    },
  }
  OPEN.fmt = () => tkOpen('fmt')

  // ==================== 22. 主题设置页：上面是美化，下面是方案；以及编辑美化页 ====================
  // ---------- 22.1 美化：读取和写入 ----------
  // 美化的完整数据从酒馆读一次；列表的名字以酒馆「UI 主题」下拉框为准
  let thObjs = new Map(), thVer = ''
  async function thLoad() {
    try { const r = await post('/api/settings/get', {}); const j = await r.json(); thObjs = new Map((j.themes || []).filter(x => x && x.name).map(x => [x.name, x])) } catch (e) { console.warn('[侧边栏] 读美化失败', e) }
  }
  const thNames = () => { const s = $('#themes'); const n = s ? [...s.options].map(o => o.value).filter(Boolean) : []; return n.length ? n : [...thObjs.keys()] }
  const thCur = () => themeVal()
  // 酒馆内存里的美化列表：能拿到就一起改，改完不用刷新
  async function thMem() { try { const m = await stMod('power-user.js'); return Array.isArray(m.themes) ? m.themes : null } catch (e) { return null } }
  async function stVer() {
    if (thVer) return thVer
    try { const r = await fetch('/version'); const j = await r.json(); thVer = j.pkgVersion || '' } catch (e) {}
    if (!thVer) thVer = tx($('#version_display'))
    return thVer
  }
  function thUse(n) {
    const s = $('#themes'); if (!s) return toast('没找到酒馆的 UI 主题下拉框', 'warning')
    s.value = n; trig(s, 'change')
    setTimeout(() => secList('th'), 300)
  }
  function thUnique(n) { const all = new Set(thNames()); let x = n + ' 副本', i = 2; while (all.has(x)) x = `${n} 副本 ${i++}`; return x }
  function thAddOpt(n) { const s = $('#themes'); if (s && ![...s.options].some(o => o.value === n)) { const o = D.createElement('option'); o.value = o.textContent = n; s.appendChild(o) } }
  // 保存一个美化的自定义 CSS：只改 CSS，其他内容不动；正在用的美化同时更新页面
  async function thSaveCss(n, css) {
    if (!thObjs.size) await thLoad()
    const old = thObjs.get(n); if (!old) throw new Error('没读到这个美化的数据，没有保存')
    const o = Object.assign({}, old, { custom_css: css })
    await post('/api/themes/save', o)
    thObjs.set(n, o)
    const mem = await thMem(); if (mem) { const t = mem.find(x => x.name === n); if (t) t.custom_css = css }
    if (n === thCur()) { const ta = $('#customCSS'); if (ta) { ta.value = css; trig(ta, 'input') } }
    else if (!mem) toast('已保存。这个美化刷新页面后再选用，才会用上新的 CSS', 'info', { timeOut: 8000 })
  }
  // 复制：能改酒馆内存时直接存；不能时借用酒馆自己的导入（导入后酒馆会切到副本）
  async function thCopy(n) {
    if (!thObjs.size) await thLoad()
    const old = thObjs.get(n); if (!old) throw new Error('没读到这个美化的数据')
    const o = Object.assign({}, old, { name: thUnique(n) }), mem = await thMem()
    if (mem) { await post('/api/themes/save', o); mem.push(o); thObjs.set(o.name, o); thAddOpt(o.name) }
    else {
      const inp = $('#ui_preset_import_file'); if (!inp || !W.DataTransfer) throw new Error('没找到酒馆的导入入口')
      const dt = new W.DataTransfer(); dt.items.add(new W.File([JSON.stringify(o, null, 2)], o.name + '.json', { type: 'application/json' }))
      inp.files = dt.files; trig(inp, 'change')
      thObjs.set(o.name, o)
    }
    toast('已复制为「' + o.name + '」', 'success')
    setTimeout(() => secList('th'), 400)
  }
  // 重命名：酒馆没有改名的接口，先存一份新名字的，再删掉原来的；正在用的美化同时换名字
  async function thRename(old, nw) {
    if (thNames().includes(nw)) throw new Error('已经有同名的美化了')
    if (!thObjs.size) await thLoad()
    const o = thObjs.get(old); if (!o) throw new Error('没读到这个美化的数据')
    const n = Object.assign({}, o, { name: nw })
    await post('/api/themes/save', n)
    await post('/api/themes/delete', { name: old })
    thObjs.delete(old); thObjs.set(nw, n)
    const mem = await thMem(); if (mem) { const t = mem.find(x => x.name === old); if (t) t.name = nw }
    const op = $$('#themes option').find(x => x.value === old); if (op) { op.value = nw; op.textContent = nw }
    const p = pu(); if (p.theme === old) { p.theme = nw; const s = $('#themes'); if (s) s.value = nw }
    const s2 = P2(); if (s2.tpin[old]) { s2.tpin[nw] = 1; delete s2.tpin[old] }
    save(); later(); toast('已重命名', 'success')
  }
  async function thDel(list0) {
    const now = thCur()
    if (list0.includes(now)) toast('正在用的美化不能删除，已跳过', 'warning')
    const list = list0.filter(n => n !== now); if (!list.length) return false
    const r = await ask({ title: list.length > 1 ? `删除 ${list.length} 个美化` : '删除美化', info: '删除后无法恢复。关掉开关的会保留。', items: list.map(n => ({ n })), no: '保留' })
    if (!r || !r.pick.length) return false
    const mem = await thMem(), fail = [], s = P2()
    for (const n of r.pick) {
      try { await post('/api/themes/delete', { name: n }) } catch (e) { fail.push(n); continue }
      const o = $$('#themes option').find(x => x.value === n); if (o) o.remove()
      if (mem) { const i = mem.findIndex(x => x.name === n); if (i >= 0) mem.splice(i, 1) }
      thObjs.delete(n); delete s.tpin[n]
    }
    save()
    if (fail.length) toast('以下美化没能删除：' + fail.join('、'), 'error', { timeOut: 8000 }); else toast('已删除', 'success')
    return true
  }
  async function thExport(n) {
    if (!thObjs.size) await thLoad()
    const o = thObjs.get(n); if (!o) return toast('没读到这个美化的数据', 'warning')
    dl(n, o)
  }
  // 导入、新建之后：16 秒内每 0.8 秒看一次列表有没有变
  function thWatch() {
    let n = 0, len = thNames().length; clearInterval(tkWT)
    tkWT = setInterval(async () => {
      if (++n > 20 || tkCur !== 'theme') return clearInterval(tkWT)
      if (thNames().length !== len) { len = thNames().length; await thLoad(); secList('th') }
    }, 800)
  }
  // 加号：导入用酒馆自带的导入；新建用酒馆的「另存为」，用当前设置存成新美化
  function thMenu(k) {
    const b = k === 'imp' ? ($('#ui_preset_import_button') || $('#ui_preset_import_file')) : $('#ui-preset-save-button')
    if (!b) return toast('没找到酒馆的' + (k === 'imp' ? '导入' : '另存为') + '按钮', 'warning')
    b.click(); thWatch()
  }
  // 清理缓存（2026-12-20 二改）：删掉美化后导入还提示「已存在」，是 tt/WebView 缓存和酒馆内存里的旧美化列表没同步，
  // 以前只能划掉 tt 重启。这里清浏览器 CacheStorage 和本地暂存里跟主题/预设/缓存有关的键（不动登录凭证类键），
  // 再按服务器重新对齐美化列表（thObjs、酒馆内存 themes 数组、#themes 下拉框三处一起），最后刷新页面。
  // 同步时搜 clearCache 整段带过去。
  async function clearCache() {
    const r = await ask({ title: '清理缓存', info: '删掉美化后导入还提示已存在时用。会清浏览器缓存和本地暂存、按服务器重新对齐美化列表，然后刷新页面。聊天、角色和设置不会删。', ok: '清理并刷新', pri: true })
    if (!r) return
    let n = 0
    for (const st of [W.localStorage, W.sessionStorage]) {
      try {
        const ks = []
        for (let i = 0; i < st.length; i++) { const k = st.key(i); if (k && /(theme|preset|cache|glass|moli|softlight|ts-)/i.test(k) && !/(token|auth|password|secret|credential)/i.test(k)) ks.push(k) }
        ks.forEach(k => { st.removeItem(k); n++ })
      } catch (e) {}
    }
    try { if (W.caches) { for (const k of await W.caches.keys()) { if (await W.caches.delete(k)) n++ } } } catch (e) {}
    try { if (W.navigator && navigator.serviceWorker) { for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.update().catch(() => {}) } } catch (e) {}
    try {
      await thLoad()
      const mem = await thMem(); if (mem) mem.splice(0, mem.length, ...thObjs.values())
      const sel = $('#themes')
      if (sel) {
        const cur = sel.value
        ;[...sel.options].forEach(o => { if (o.value && !thObjs.has(o.value)) o.remove() })
        thObjs.forEach((v, k) => thAddOpt(k))
        if (thObjs.has(cur)) sel.value = cur
      }
      secList('th')
    } catch (e) { console.warn('[侧边栏] 清缓存时对齐美化列表失败', e) }
    toast('已清理 ' + n + ' 项缓存，正在刷新…', 'success')
    setTimeout(() => { try { W.location.reload() } catch (e) {} }, 700)
  }
  // 方案的加号：新建一套方案后马上打开编辑方案页；导入选一个方案文件
  function scMenu(k) {
    if (k === 'imp') { const f = $('[data-scf]', tkEl()); if (f) { f.value = ''; f.click() } return }
    const o = schNew(); if (o) edOpen(o.id)
  }
  async function scImport(file) {
    if (!file) return
    try { schImport(JSON.parse(await file.text())) } catch (e) { toast('读不出这个文件：' + why(e), 'warning') }
  }

  // ---------- 22.2 主题设置页：最上面是字体（第 22.4 节），下面美化、方案两块列表；每行重命名、导出、复制、删除、置顶、铅笔 ----------
  const SEC = { th: { q: '', multi: false, sel: new Set() }, sc: { q: '', multi: false, sel: new Set() } }
  // tkRen：正在重命名的那一行 { sec: 'th' 美化 / 'sc' 方案 / 'te' 编辑美化页, key, old }
  let tkRen = null
  const ACTS = [['ren', '重命名', 'fa-i-cursor'], ['exp', '导出', 'fa-file-export'], ['copy', '复制', 'fa-copy'], ['del', '删除', 'fa-trash-can']]
  const MENU_TH = '<button type="button" data-pm="imp"><i class="fa-solid fa-file-import"></i>导入美化</button><button type="button" data-pm="new"><i class="fa-solid fa-plus"></i>新建美化</button><button type="button" data-pm="cache"><i class="fa-solid fa-broom"></i>清理缓存</button>'
  const MENU_SC = '<button type="button" data-pm="imp"><i class="fa-solid fa-file-import"></i>导入方案</button><button type="button" data-pm="new"><i class="fa-solid fa-plus"></i>新建方案</button>'
  const secHtml = (k, title, menu) => `<div class="sec" data-sec="${k}"><b class="sub">${title}</b><div class="tb" data-sb="${k}"></div>
    <div class="mn btns" data-sm="${k}">${menu}</div><div class="lst" data-sl="${k}"></div></div>`
  const sortKey = k => k === 'th' ? 'tsort' : 'ssort'
  const secEl = () => { const el = D.getElementById('tsk'); return el && tkCur === 'theme' && lyOn(el) ? el : null }
  function secBar(k) {
    const el = secEl(), b = el && $(`[data-sb="${k}"]`, el); if (!b) return
    const st = SEC[k], down = P2()[sortKey(k)] === -1
    b.innerHTML = `<input type="search" class="fi" data-q="${k}" placeholder="${k === 'th' ? '搜索美化' : '搜索方案'}" value="${esc(st.q)}">
      <button type="button" class="ib" data-pa="sort" title="切换排序"><span>${down ? 'Z-A' : 'A-Z'}</span></button>
      <button type="button" class="ib${st.multi ? ' on' : ''}" data-pa="multi" title="多选"><i class="fa-solid fa-list-check"></i></button>
      <button type="button" class="ib del bad" data-pa="mdel" title="删除选中的"><i class="fa-solid fa-trash-can"></i></button>
      <button type="button" class="ib add" data-pa="add" title="${k === 'th' ? '导入或新建美化' : '导入或新建方案'}"><i class="fa-solid fa-plus"></i></button>`
    const s = $(`[data-sec="${k}"]`, el); if (s) s.classList.toggle('multi', st.multi)
  }
  function secRow(key, name, o) {
    return `<div class="row${o.cur ? ' cur' : ''}" data-n="${esc(key)}">
      <div class="pick" data-pick="1"><span class="ck${o.sel ? ' on' : ''}"><i class="fa-solid fa-check"></i></span>
        ${o.ren ? `<input type="text" class="fi ren" value="${esc(name)}">` : `<span class="nm" title="${esc(name)}">${esc(name)}</span>`}</div>
      <div class="acts">${ACTS.map(([k, zh, i]) => `<button type="button" class="ab" data-ra="${k}" title="${zh}"><i class="fa-solid ${i}"></i></button>`).join('')}
        <button type="button" class="ab${o.pin ? ' on' : ''}" data-ra="pin" title="${o.pin ? '取消置顶' : '置顶'}"><i class="fa-solid fa-thumbtack"></i></button>
        <button type="button" class="ab" data-ra="edit" title="编辑"><i class="fa-solid fa-pencil"></i></button></div></div>`
  }
  // 置顶的排在最前，其余按名字排序。主题设置页没开着时什么都不做（方案变化时第 5 章也会调用这里）
  function secList(k) {
    const el = secEl(), l = el && $(`[data-sl="${k}"]`, el); if (!l) return
    const st = SEC[k], q = st.q.trim().toLowerCase(), dir = P2()[sortKey(k)] === -1 ? -1 : 1
    const isRen = key => !!tkRen && tkRen.sec === k && tkRen.key === key
    let rows
    if (k === 'th') {
      const now = thCur(), pin = P2().tpin
      rows = thNames().filter(n => !q || n.toLowerCase().includes(q)).sort((a, b) => (!!pin[b] - !!pin[a]) || dir * a.localeCompare(b, 'zh'))
        .map(n => secRow(n, n, { cur: n === now, pin: !!pin[n], sel: st.sel.has(n), ren: isRen(n) }))
    } else {
      const now = schCur().id
      rows = schemes().filter(x => !q || String(x.n).toLowerCase().includes(q)).sort((a, b) => (!!b.pin - !!a.pin) || dir * String(a.n).localeCompare(String(b.n), 'zh'))
        .map(x => secRow(x.id, x.n, { cur: x.id === now, pin: !!x.pin, sel: st.sel.has(x.id), ren: isRen(x.id) }))
    }
    l.innerHTML = rows.join('') || `<div class="empty">${q ? '没有符合的' : (k === 'th' ? '还没有美化' : '还没有方案')}</div>`
    const i = $('.fi.ren', l); if (i) { i.focus(); i.select() }
  }
  // 重命名：回车或点别处保存，Esc 取消
  async function renOk(inp) {
    const r = tkRen; if (!r) return
    tkRen = null
    const v = inp.value.trim()
    if (!inp.dataset.cancel && v && v !== r.old) {
      try {
        if (r.sec === 'sc') schRename(r.key, v)
        else { await thRename(r.key, v); if (r.sec === 'te' && te) te.name = v }
      } catch (e) { toast('重命名失败：' + why(e), 'error') }
    }
    if (r.sec === 'te') teTop()
    secList('th'); secList('sc')
  }
  async function thRow(k, n) {
    if (k === 'ren') { tkRen = { sec: 'th', key: n, old: n }; return secList('th') }
    if (k === 'exp') return thExport(n)
    if (k === 'copy') return thCopy(n)
    if (k === 'del') { if (await thDel([n])) secList('th'); return }
    if (k === 'pin') { const s = P2(); if (s.tpin[n]) delete s.tpin[n]; else s.tpin[n] = 1; save(); return secList('th') }
    if (k === 'edit') return teOpen(n)
  }
  function scRow(k, id) {
    const o = schOf(id); if (!o) return
    if (k === 'ren') { tkRen = { sec: 'sc', key: id, old: o.n }; return secList('sc') }
    if (k === 'exp') return schExport(id)
    if (k === 'copy') { const n = schNew(o); if (n) toast('已复制为「' + n.n + '」', 'success'); return }
    if (k === 'del') return void schDel([id])
    if (k === 'pin') return schPin(id)
    if (k === 'edit') return edOpen(id)
  }
  TK.theme = {
    title: '主题设置', lite: true,
    async render(el) {
      for (const k of ['th', 'sc']) SEC[k] = { q: '', multi: false, sel: new Set() }
      tkRen = null; fntDel = false
      // 新布局：字体、美化、方案；酒馆原来的布局：用户设置的全部内容
      $('.bd', el).innerHTML = `<div class="split tsk-lonly">${fntHtml()}<div class="div"></div>${secHtml('th', '美化', MENU_TH)}<div class="div"></div>${secHtml('sc', '方案', MENU_SC)}
        <input type="file" accept=".json,application/json" data-scf hidden></div><div class="nat tsk-full" data-nat></div>`
      const us = $('#user-settings-block'), nat = $('[data-nat]', el)
      if (us) [...us.children].forEach(ch => take(ch, nat, 'tsk'))
      fntPaint(); secBar('th'); secBar('sc'); secList('th'); secList('sc')
      stVer().then(v => { const s = $('.hd .hr', el); if (s && tkCur === 'theme') s.textContent = v ? 'SillyTavern ' + v : '' })
      await thLoad(); secList('th')
    },
    async click(t) {
      if (t.closest('.nat')) return
      if (t.closest('[data-fnt]')) return fntClick(t)
      const s = t.closest('[data-sec]'); if (!s) return
      const k = s.dataset.sec, st = SEC[k], el = tkEl()
      const a = t.closest('[data-pa]')
      if (a) {
        const x = a.dataset.pa
        if (x === 'sort') { const p = P2(), f = sortKey(k); p[f] = p[f] === -1 ? 1 : -1; save(); secBar(k); return secList(k) }
        if (x === 'multi') { st.multi = !st.multi; st.sel.clear(); secBar(k); return secList(k) }
        if (x === 'add') return void $(`[data-sm="${k}"]`, el).classList.toggle('on')
        if (x === 'mdel') {
          if (!st.sel.size) return toast('先勾选要删除的', 'info')
          const ok = k === 'th' ? await thDel([...st.sel]) : await schDel([...st.sel])
          if (ok) { st.multi = false; st.sel.clear(); secBar(k) }
          return secList(k)
        }
        return
      }
      const m = t.closest('[data-pm]')
      if (m) { $(`[data-sm="${k}"]`, el).classList.remove('on'); if (k === 'th' && m.dataset.pm === 'cache') return void clearCache().catch(errs); return k === 'th' ? thMenu(m.dataset.pm) : scMenu(m.dataset.pm) }
      const row = t.closest('.row[data-n]'); if (!row || t.closest('.fi.ren')) return
      const n = row.dataset.n, ra = t.closest('[data-ra]')
      if (ra) return k === 'th' ? thRow(ra.dataset.ra, n) : scRow(ra.dataset.ra, n)
      if (!t.closest('[data-pick]')) return
      if (st.multi) { if (st.sel.has(n)) st.sel.delete(n); else st.sel.add(n); const ck = $('.ck', row); if (ck) ck.classList.toggle('on', st.sel.has(n)); return }
      if (k === 'th') thUse(n); else schUse(n)
    },
    input(t, e) {
      // CSS 码：随内容变高，最多 4 行，再多就在框里滚动
      if (t.matches('[data-fc]')) { t.style.height = 'auto'; t.style.height = Math.min(96, t.scrollHeight) + 'px'; return }
      if (t.matches('[data-q]')) { if (e.type === 'input') { SEC[t.dataset.q].q = t.value; secList(t.dataset.q) } return }
      if (t.matches('[data-scf]') && e.type === 'change') return scImport(t.files && t.files[0])
    },
    leave() { tkRen = null; fntDel = false; return true },
  }
  OPEN.theme = () => tkOpen('theme')

  // ---------- 22.3 编辑美化：盖在主题设置页上面；点右上角的 × 时，有改动先问是否保存 ----------
  // te = { name, val 自定义 CSS 的草稿, dirty }
  let te = null
  const teEl = () => layer('tsk-ed', '', el => {
    el.addEventListener('click', e => { if (te) safe(teClick)(e.target) })
    el.addEventListener('input', e => { if (te && e.target.matches('[data-tcss]')) { const was = te.dirty; te.val = e.target.value; te.dirty = true; if (!was) teTop() } })
    el.addEventListener('focusout', e => { if (e.target.matches && e.target.matches('.fi.ren')) renOk(e.target) })
  })
  async function teOpen(n) {
    if (!thObjs.has(n)) await thLoad()
    const o = thObjs.get(n)
    if (!o && n !== thCur()) return toast('没读到这个美化的数据', 'warning')
    const css = n === thCur() && $('#customCSS') ? $('#customCSS').value : String((o && o.custom_css) || '')
    te = { name: n, val: css, dirty: false }; tkRen = null
    const el = teEl()
    el.innerHTML = hd('编辑美化') + `<div class="top" data-et></div><textarea class="fi" data-tcss spellcheck="false" placeholder="自定义 CSS">${esc(css)}</textarea>`
    teTop(); lyOpen(el, teBack)
  }
  function teTop() {
    const el = te && $('[data-et]', teEl()); if (!el) return
    const r = tkRen && tkRen.sec === 'te'
    el.innerHTML = `<div class="tx">${r ? `<input type="text" class="fi ren" value="${esc(te.name)}">` : `<span class="nm" title="${esc(te.name)}">${esc(te.name)}</span>`}
        <span class="sm">${te.dirty ? '有改动没保存' : ''}</span></div>
      ${ACTS.map(([k, zh, i]) => `<button type="button" class="ib${k === 'del' ? ' bad' : ''}" data-te="${k}" title="${zh}"><i class="fa-solid ${i}"></i></button>`).join('')}`
    if (r) { const i = $('.fi.ren', el); if (i) { i.focus(); i.select() } }
  }
  function teClose() { te = null; tkRen = null; const el = teEl(); lyClose(el, () => { if (!lyOn(el)) el.innerHTML = '' }); secList('th') }
  async function teBack() {
    if (!te) return teClose()
    if (te.dirty) {
      const r = await askSave(`「${te.name}」的自定义 CSS 还没保存。`)
      if (r === 'stay') return
      if (r === 'save') { try { await thSaveCss(te.name, te.val); toast('已保存', 'success') } catch (e) { return toast('保存失败：' + why(e), 'error') } }
    }
    teClose()
  }
  async function teClick(t) {
    const b = t.closest('[data-te]'); if (!b) return
    const k = b.dataset.te
    if (k === 'ren') { tkRen = { sec: 'te', key: te.name, old: te.name }; return teTop() }
    if (k === 'exp') return thExport(te.name)
    if (k === 'copy') return thCopy(te.name)
    if (k === 'del') { if (await thDel([te.name])) { te.dirty = false; teClose() } }
  }

  // ---------- 22.4 字体：主题设置页最上面一块 ----------
  // 字体标签记在 S().fonts = { list: [{ n 名称（4 个字以内）, css CSS 码, fam 字体名 }], cur 正在用的名称 }
  // 正在用的字体作用在整个界面（第 5.3 节写进 #ts-pal）；加载页的「Silly Tavern」标题不变
  let fntDel = false
  // 默认的三个字体：第一次运行时加进去，放在最前面；删掉后不再自动加回来
  const FONT_DEF = [
    { n: '思源黑体', css: '@import url("https://fontsapi.zeoseven.com/69/main/result.css");\n\nbody {\n    font-family: "Noto Sans CJK";\n    font-weight: normal;\n}' },
    { n: '屏显臻宋', css: '@import url("https://fontsapi.zeoseven.com/79/main/result.css");\n\nbody {\n    font-family: "Clear Han Serif";\n    font-weight: normal;\n}' },
    { n: '霞鹜文楷', css: '@import url("https://fontsapi.zeoseven.com/292/main/result.css");\n\nbody {\n    font-family: "LXGW WenKai";\n    font-weight: normal;\n}' },
  ]
  function fontData() {
    const s = S()
    if (!s.fonts || typeof s.fonts !== 'object') s.fonts = { list: [], cur: '' }
    const f = s.fonts
    if (!Array.isArray(f.list)) f.list = []
    let dirty = false
    // 第一次运行：每套方案里以前填的字体搬成标签，名字取前 4 个字；当前方案填过字体就默认选中它
    if (!f.mig) {
      f.mig = 1; dirty = true
      const list = Array.isArray(s.schemes) ? s.schemes : [], cur = list.find(x => x.id === s.schCur)
      for (const sc of list) {
        const fn = String(sc.font || '').trim(); if (!fn) continue
        const n = fn.slice(0, 4)
        if (!f.list.some(x => x.n === n)) f.list.push({ n, css: fn, fam: fn })
        if (sc === cur && !f.cur) f.cur = n
      }
    }
    // 默认的三个字体：只加一次，同名的已经有了就不加
    if (!f.def) {
      f.def = 1; dirty = true
      const add = FONT_DEF.filter(d => !f.list.some(x => x.n === d.n)).map(d => ({ n: d.n, css: d.css, fam: fontFamOf(d.css) }))
      f.list = add.concat(f.list)
    }
    if (dirty) { const c = ctx(); if (c && c.saveSettingsDebounced) c.saveSettingsDebounced() }
    return f
  }
  // 从 CSS 码里读出字体名：先找 font-family（@font-face 和 body{...} 里都有）；再找 @import 链接里的 family=；只填了名字就用这个名字
  function fontFamOf(css) {
    const s = String(css || '').trim(); if (!s) return ''
    let m = s.match(/font-family\s*:\s*["']?([^;"'}]+?)["']?\s*[;}]/i)
    if (m) return m[1].split(',')[0].trim()
    m = s.match(/family=([^&:;)"'\s]+)/i)
    if (m) { let v = m[1]; try { v = decodeURIComponent(v) } catch (e) {} return v.replace(/\+/g, ' ').trim() }
    if (!/[{};@()]/.test(s)) return s.replace(/["']/g, '').split(',')[0].trim()
    return ''
  }
  const fontCur = () => { const f = fontData(); return f.list.find(x => x.n === f.cur) || null }
  function fontFam() { const t = fontCur(); return t ? t.fam : '' }
  // 带 @import、@font-face 或者 {...} 规则的 CSS 码原样写进样式；只填了字体名的，用设备上已经装了的字体
  function fontCssText() { const t = fontCur(); return t && /@(import|font-face)|\{/i.test(t.css) ? t.css + '\n' : '' }
  // 第一行：名称、删除、加号；第二行：CSS 码；下面是字体标签
  const fntHtml = () => `<div class="fnt" data-fnt><b class="sub">字体</b>
    <div class="tb"><input type="text" class="fi" data-fn maxlength="4" placeholder="字体名称（4 个字以内）">
      <button type="button" class="ib" data-fa="del" title="删除字体标签"><i class="fa-solid fa-trash-can"></i></button>
      <button type="button" class="ib add" data-fa="add" title="添加字体"><i class="fa-solid fa-plus"></i></button></div>
    <textarea class="fi" data-fc rows="1" spellcheck="false" placeholder="CSS 码：@import url(...)、@font-face{...}，或者设备上已装的字体名"></textarea>
    <div class="chips" data-fl></div></div>`
  // 字体标签：点一下用上，标签变成主题色；再点一次取消，恢复美化里的字体。删除模式下每个标签右边有 ×
  function fntPaint() {
    const el = D.getElementById('tsk'), box = el && tkCur === 'theme' && $('[data-fl]', el); if (!box) return
    const f = fontData(), b = $('[data-fa="del"]', el); if (b) b.classList.toggle('on', fntDel)
    box.innerHTML = f.list.map(x => `<button type="button" class="tg${x.n === f.cur ? ' on' : ''}" data-ft="${esc(x.n)}" title="${esc(x.fam)}"><span class="t">${esc(x.n)}</span>${fntDel ? `<span class="x" data-fx="${esc(x.n)}" title="删除"><i class="fa-solid fa-xmark"></i></span>` : ''}</button>`).join('')
      || '<span class="note">还没有字体。填好名称和 CSS 码，点加号添加</span>'
  }
  // 添加：两个都填了才能加；名字和已有的重复时，用新的 CSS 码覆盖旧的
  function fntAdd() {
    const el = tkEl(), ni = $('[data-fn]', el), ci = $('[data-fc]', el); if (!ni || !ci) return
    const n = ni.value.trim().slice(0, 4), css = ci.value.trim()
    if (!n || !css) return toast('字体名称和 CSS 码都要填', 'info')
    const fam = fontFamOf(css)
    if (!fam) return toast('没从 CSS 码里读出字体名。请填 @import、@font-face，或者直接填字体名', 'warning', { timeOut: 8000 })
    const f = fontData(), old = f.list.find(x => x.n === n)
    if (old) Object.assign(old, { css, fam }); else f.list.push({ n, css, fam })
    save()
    if (f.cur === n) applyPal()
    ni.value = ''; ci.value = ''; ci.style.height = ''
    toast(old ? `已更新「${n}」` : `已添加「${n}」，点标签就能用上`, 'success')
    fntPaint()
  }
  // 删除：直接删，不弹确认；删的是正在用的字体，就恢复美化里的字体
  function fntRemove(n) {
    const f = fontData()
    f.list = f.list.filter(x => x.n !== n)
    if (f.cur === n) { f.cur = ''; applyPal(); later() }
    if (!f.list.length) fntDel = false
    save(); fntPaint()
  }
  function fntClick(t) {
    const a = t.closest('[data-fa]')
    if (a) {
      if (a.dataset.fa === 'add') return fntAdd()
      if (!fontData().list.length) return toast('还没有字体标签', 'info')
      fntDel = !fntDel; return fntPaint()
    }
    const x = t.closest('[data-fx]'); if (x) return fntRemove(x.dataset.fx)
    const tg = t.closest('[data-ft]')
    if (tg) { const f = fontData(); f.cur = f.cur === tg.dataset.ft ? '' : tg.dataset.ft; save(); applyPal(); later(); fntPaint() }
  }

  // ==================== 23. 背景页：一行四张方图；点图片设为聊天背景 ====================
  // ---------- 23.1 读取：图片名单和上传时间（读图片文件的修改时间） ----------
  let bgNames = [], bq = '', bMulti = false, bTok = 0
  const bSel = new Set(), bgT = {}
  const bgUrl = n => '/backgrounds/' + encodeURIComponent(n)
  const bgThumb = n => '/thumbnail?type=bg&file=' + encodeURIComponent(n)
  const bgNative = n => $(`#bg_menu_content .bg_example[bgfile="${W.CSS.escape(n)}"]`)
  // 现在的聊天背景：读背景层的图片地址
  function bgCur() {
    for (const id of ['#bg_custom', '#bg1']) {
      const el = $(id); if (!el) continue
      const m = String(W.getComputedStyle(el).backgroundImage || '').match(/backgrounds\/([^"')?]+)/)
      if (m) { try { return decodeURIComponent(m[1]) } catch (e) { return m[1] } }
    }
    return ''
  }
  async function bgLoad() {
    const my = ++bTok
    let ns = []
    try {
      const r = await post('/api/backgrounds/all', {}), j = await r.json()
      const a = Array.isArray(j) ? j : (j.images || j.backgrounds || [])
      ns = a.map(x => typeof x === 'string' ? x : (x && (x.filename || x.name))).filter(Boolean)
    } catch (e) {}
    if (!ns.length) ns = $$('#bg_menu_content .bg_example').map(x => x.getAttribute('bgfile')).filter(Boolean)
    if (my !== bTok) return
    bgNames = [...new Set(ns)]; bgPaint()
    // 修改时间：每次读 8 张，读完重新排一次
    const need = bgNames.filter(n => !(n in bgT))
    for (let i = 0; i < need.length; i += 8) {
      await Promise.all(need.slice(i, i + 8).map(async n => {
        try { const r = await fetch(bgUrl(n), { method: 'HEAD', cache: 'no-cache' }); const lm = r.headers.get('last-modified'); bgT[n] = lm ? Date.parse(lm) || 0 : 0 } catch (e) { bgT[n] = 0 }
      }))
      if (my !== bTok) return
    }
    if (need.length) bgPaint()
  }

  // ---------- 23.2 画出来：默认最早上传的在前，点排序按钮倒过来 ----------
  const bgEl = () => { const el = D.getElementById('tsk'); return el && tkCur === 'bg' ? el : null }
  function bgBar() {
    const el = bgEl(), b = el && $('.tb', el); if (!b) return
    el.classList.toggle('multi', bMulti)
    b.innerHTML = `<input type="search" class="fi" placeholder="搜索图片名" value="${esc(bq)}">
      <button type="button" class="ib" data-pa="sort" title="切换排序"><span>${P2().bsort === -1 ? '新→旧' : '旧→新'}</span></button>
      <button type="button" class="ib${bMulti ? ' on' : ''}" data-pa="multi" title="多选"><i class="fa-solid fa-list-check"></i></button>
      <button type="button" class="ib del bad" data-pa="mdel" title="删除选中的"><i class="fa-solid fa-trash-can"></i></button>
      <button type="button" class="ib add" data-pa="add" title="上传图片"><i class="fa-solid fa-plus"></i></button>`
  }
  function bgPaint() {
    const el = bgEl(), l = el && $('[data-bl]', el); if (!l) return
    const q = bq.trim().toLowerCase(), dir = P2().bsort === -1 ? -1 : 1, now = bgCur()
    const a = bgNames.filter(n => !q || n.toLowerCase().includes(q)).sort((x, y) => dir * ((bgT[x] || 0) - (bgT[y] || 0)) || x.localeCompare(y))
    l.innerHTML = a.map(n => `<div class="bg${n === now ? ' cur' : ''}" data-n="${esc(n)}" title="${esc(n)}">
      <img alt="" loading="lazy" src="${esc(bgThumb(n))}" data-fb="${esc(bgUrl(n))}"><span class="ck${bSel.has(n) ? ' on' : ''}"><i class="fa-solid fa-check"></i></span></div>`).join('')
    const e = $('[data-bn]', el); if (e) { e.hidden = !!a.length; e.textContent = q ? '没有符合的图片' : '还没有背景图片，点加号上传' }
  }

  // ---------- 23.3 设为背景、上传、删除 ----------
  async function bgUse(n) {
    const el = bgNative(n)
    try { if (el) el.click(); else await slash('/bg ' + n) } catch (e) { return toast('没能换背景：' + why(e), 'error') }
    setTimeout(bgPaint, 400); ldSoon()
  }
  // 上传：用酒馆自带的上传，传完列表自动刷新
  function bgUpload() {
    const b = $('#add_bg_button'); if (!b) return toast('没找到酒馆的上传背景按钮', 'warning')
    b.click()
    let n = 0, len = $$('#bg_menu_content .bg_example').length; clearInterval(tkWT)
    tkWT = setInterval(() => {
      if (++n > 30 || tkCur !== 'bg') return clearInterval(tkWT)
      const now = $$('#bg_menu_content .bg_example').length
      if (now !== len) { len = now; bgLoad() }
    }, 800)
  }
  async function bgDel(list) {
    const r = await ask({ title: list.length > 1 ? `删除 ${list.length} 张背景` : '删除背景', info: '删除后无法恢复。关掉开关的会保留。', items: list.map(n => ({ n })), no: '保留' })
    if (!r || !r.pick.length) return false
    const fail = []
    for (const n of r.pick) {
      try { await post('/api/backgrounds/delete', { bg: n }); const el = bgNative(n); if (el) el.remove(); delete bgT[n] } catch (e) { fail.push(n) }
    }
    if (fail.length) toast('以下图片没能删除：' + fail.join('、'), 'error', { timeOut: 8000 }); else toast('已删除', 'success')
    await bgLoad()
    return true
  }
  TK.bg = {
    title: '背景设置', bar: true,
    render(el) {
      bq = ''; bMulti = false; bSel.clear()
      $('.bd', el).innerHTML = '<div class="bgs" data-bl></div><div class="empty" data-bn hidden></div>'
      bgBar(); bgLoad()
    },
    async click(t) {
      const a = t.closest('[data-pa]')
      if (a) {
        const k = a.dataset.pa
        if (k === 'sort') { const s = P2(); s.bsort = s.bsort === -1 ? 1 : -1; save(); bgBar(); return bgPaint() }
        if (k === 'multi') { bMulti = !bMulti; bSel.clear(); bgBar(); return bgPaint() }
        if (k === 'add') return bgUpload()
        if (k === 'mdel') {
          if (!bSel.size) return toast('先勾选要删除的', 'info')
          if (await bgDel([...bSel])) { bMulti = false; bSel.clear(); bgBar() }
          return bgPaint()
        }
        return
      }
      const it = t.closest('.bg[data-n]'); if (!it) return
      const n = it.dataset.n
      if (bMulti) { if (bSel.has(n)) bSel.delete(n); else bSel.add(n); const ck = $('.ck', it); if (ck) ck.classList.toggle('on', bSel.has(n)); return }
      bgUse(n)
    },
    input(t, e) { if (t.type === 'search' && e.type === 'input') { bq = t.value; bgPaint() } },
  }
  OPEN.bg = () => tkOpen('bg')

  // ==================== 24. 扩展页：每个扩展的设置区搬进来，点名字展开；编辑时拖动排序、隐藏、删除 ====================
  // ---------- 24.1 自己安装的扩展：名字和文件夹，删除和更新用 ----------
  let exList = [], exEdit = false, exInfo = null
  async function exThird() {
    if (exInfo) return exInfo
    try {
      const r = await fetch('/api/extensions/discover', { headers: hdrs() })
      const l = (await r.json()).filter(x => x && typeof x.name === 'string' && x.name.startsWith('third-party/'))
      exInfo = await Promise.all(l.map(async x => {
        let dn = ''
        try { const m = await (await fetch('/scripts/extensions/' + x.name.split('/').map(encodeURIComponent).join('/') + '/manifest.json')).json(); dn = m.display_name || '' } catch (e) {}
        return { name: x.name.slice(12), global: x.type === 'global', dn }
      }))
    } catch (e) { console.warn('[侧边栏] 读扩展列表失败', e); exInfo = [] }
    return exInfo
  }
  // 按名字找设置区对应的扩展文件夹：名字一样，或者一个包含另一个
  async function exMatch(name) {
    const a = nrm(name); if (a.length < 2) return null
    return (await exThird()).find(x => [x.dn, x.name].some(b => { b = nrm(b); return b.length >= 2 && (a === b || a.includes(b) || b.includes(a)) })) || null
  }
  async function exUpdate(b) {
    const l = await exThird(); if (!l.length) return toast('没有自己安装的扩展', 'info')
    b.disabled = true; toast(`正在检查 ${l.length} 个扩展的更新…`, 'info')
    let up = 0; const fail = []
    for (const x of l) {
      try { const r = await post('/api/extensions/update', { extensionName: x.name, global: x.global }); const j = await r.json(); if (j && j.isUpToDate === false) up++ }
      catch (e) { fail.push(x.dn || x.name) }
    }
    b.disabled = false
    toast(up ? `更新了 ${up} 个扩展，刷新页面后生效` : '所有扩展都是最新的', up ? 'success' : 'info', { timeOut: 8000 })
    if (fail.length) toast('以下扩展没能更新：' + fail.join('、'), 'error', { timeOut: 8000 })
  }
  async function exDel(x) {
    const m = await exMatch(x.name)
    if (!m) return toast('这是酒馆自带的扩展，或者没找到它的文件夹，只能隐藏。要删除请到酒馆的「管理扩展」里', 'warning', { timeOut: 8000 })
    const r = await ask({ title: '删除扩展', info: `要删除「${x.name}」（文件夹 ${m.name}）。删除后无法恢复，刷新页面后生效。`, no: '保留' })
    if (!r) return
    await post('/api/extensions/delete', { extensionName: m.name, global: m.global })
    exInfo = null
    P2().extHide[x.key] = 1; save()
    exPaint(); toast('已删除，刷新页面后生效', 'success')
  }

  // ---------- 24.2 列表 ----------
  const exEl = () => { const el = D.getElementById('tsk'); return el && tkCur === 'ext' ? el : null }
  function exSorted() {
    const ord = P2().extOrd, at = x => { const i = ord.indexOf(x.key); return i < 0 ? 1e6 + exList.indexOf(x) : i }
    return exList.slice().sort((a, b) => at(a) - at(b))
  }
  // 平时：设置区按顺序放进列表，隐藏的不放；编辑时：设置区收进暂存区，列表换成可以拖动的名字
  function exPaint() {
    const el = exEl(), l = el && $('[data-el]', el), hold = el && $('.tsk-hold', el); if (!l || !hold) return
    exList.forEach(x => hold.appendChild(x.el))
    const eb = $('[data-xa="edit"]', el); if (eb) eb.classList.toggle('on', exEdit)
    l.innerHTML = ''
    if (!exList.length) { l.innerHTML = '<div class="empty">没找到扩展的设置区</div>'; return }
    const hide = P2().extHide
    if (exEdit) {
      l.innerHTML = exSorted().map(x => `<div class="row${hide[x.key] ? ' off' : ''}" data-ek="${esc(x.key)}"><span class="grip" data-grip="1" title="按住拖动排序"><i class="fa-solid fa-grip-lines"></i></span>
        <span class="nm" style="flex:1" title="${esc(x.name)}">${esc(x.name)}</span>
        <button type="button" class="ab" data-ea="hide" title="${hide[x.key] ? '显示' : '隐藏'}"><i class="fa-solid ${hide[x.key] ? 'fa-eye-slash' : 'fa-eye'}"></i></button>
        <button type="button" class="ab" data-ea="del" title="删除"><i class="fa-solid fa-trash-can"></i></button></div>`).join('')
      return
    }
    let n = 0
    for (const x of exSorted()) { if (hide[x.key]) continue; const w = D.createElement('div'); w.className = 'ext'; w.appendChild(x.el); l.appendChild(w); n++ }
    if (!n) l.innerHTML = '<div class="empty">所有扩展都隐藏了，点编辑可以重新显示</div>'
  }
  // 容器里的每一块都收进来：名字读里面第一个折叠栏的标题，读不到就用前 30 个字
  // 这第一个折叠栏就是这个扩展最外层的那一个：标上 tsk-top，展开后吸顶只认它（见 2.16），不管它套了几层
  function exCollect(hold) {
    const seen = {}
    exList = []
    for (const id of ['#extensions_settings', '#extensions_settings2']) {
      const c = $(id); if (!c) continue
      for (const el of [...c.children]) {
        if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName)) continue
        const dr = el.classList.contains('inline-drawer') ? el : $('.inline-drawer', el)
        const name = tx(dr && $('.inline-drawer-header', dr)) || tx(el).slice(0, 30)
        if (!name) continue
        if (dr) dr.classList.add('tsk-top')
        seen[name] = (seen[name] || 0) + 1
        exList.push({ el, name, key: seen[name] > 1 ? name + '#' + seen[name] : name })
        take(el, hold, 'tsk')
      }
    }
  }
  // 管理扩展程序：点酒馆原来的按钮；新弹出的窗口标上 tsk-pop，换成和右侧边栏一样的毛玻璃（见 2.16）
  let exPopT = 0
  function exManage() {
    const b = $('#extensions_details')
    if (!b) return toast('没找到酒馆的「管理扩展程序」按钮', 'warning')
    const before = new Set($$('dialog.popup'))
    b.click()
    let n = 0; clearInterval(exPopT)
    exPopT = setInterval(() => {
      const open = $$('dialog.popup[open]'), d = open.find(x => !before.has(x)) || open[open.length - 1]
      if (d) { d.classList.add('tsk-pop'); return clearInterval(exPopT) }
      if (++n > 40) clearInterval(exPopT)
    }, 50)
  }
  TK.ext = {
    title: '扩展程序', bar: true,
    render(el) {
      exEdit = false; exInfo = null
      $('.tb', el).innerHTML = `<span class="sp"></span>
        <button type="button" class="ib" data-xa="mng" title="管理扩展程序"><i class="fa-solid fa-cubes"></i></button>
        <button type="button" class="ib" data-xa="up" title="更新自己安装的扩展"><i class="fa-solid fa-rotate"></i></button>
        <button type="button" class="ib" data-xa="edit" title="编辑"><i class="fa-solid fa-pen-to-square"></i></button>
        <button type="button" class="ib add" data-xa="add" title="安装扩展"><i class="fa-solid fa-plus"></i></button>`
      // 列表带 nat 类：扩展自己的按钮、条目去掉外框，开关放到最右边（见 2.10）
      $('.bd', el).innerHTML = '<div class="tsk-hold"></div><div class="lst nat" data-el></div>'
      exCollect($('.tsk-hold', el))
      exPaint()
    },
    async click(t) {
      const a = t.closest('[data-xa]')
      if (a) {
        const k = a.dataset.xa
        if (k === 'mng') return exManage()
        if (k === 'up') return exUpdate(a)
        if (k === 'edit') { exEdit = !exEdit; return exPaint() }
        if (k === 'add') { const b = $('#third_party_extension_button'); if (b) b.click(); else toast('没找到酒馆的安装扩展按钮', 'warning'); return }
        return
      }
      const ea = t.closest('[data-ea]'); if (!ea) return
      const x = exList.find(y => y.key === ea.closest('[data-ek]').dataset.ek); if (!x) return
      if (ea.dataset.ea === 'hide') { const s = P2(); if (s.extHide[x.key]) delete s.extHide[x.key]; else s.extHide[x.key] = 1; save(); return exPaint() }
      if (ea.dataset.ea === 'del') return exDel(x)
    },
    // 编辑时按住三道横线上下拖动
    down(e) {
      const g = e.target.closest && e.target.closest('[data-grip]'); if (!g || !exEdit) return
      const it = g.closest('[data-ek]'); if (!it) return
      dragBegin(e, it, {
        rows: () => $$('[data-ek]', exEl()),
        done() { P2().extOrd = $$('[data-ek]', exEl()).map(x => x.dataset.ek); save() },
      })
    },
  }
  OPEN.ext = () => tkOpen('ext')

  // ---------- 24.3 装载和卸下（第 32 章调用）：在酒馆里换了美化时，刷新主题设置页的美化列表 ----------
  function tkMount() {
    fOn(D, 'change', e => { if (e.target && e.target.id === 'themes') { later(); setTimeout(() => secList('th'), 300) } }, true)
  }
  function tkOff() {
    tkLeave(); te = null; tkRen = null; tkCur = ''; exList = []
  }

  // ==================== 25. 预设：分组数据，兼容柏宝箱（ST-BaiBai-Tools） ====================
  // ---------- 25.1 读写路径、条目的身份和触发器 ----------
  // 主格式：预设的 extensions.baibaiToolkit.presetPromptGroups = { version: 1, groups: [{ id, name, order, collapsed, enabled }], prompts: { 条目 id: { groupId } } }
  // 旧格式：extensions.entryGrouping（起止范围或成员列表），只读
  const TH = () => W.__moliTH
  const GP = 'baibaiToolkit.presetPromptGroups', GP_OLD = 'entryGrouping'
  const getPath = (o, p) => {
    if (!o || typeof o !== 'object') return null
    const v = String(p || '').split('.').filter(Boolean).reduce((a, k) => (a && typeof a === 'object' ? a[k] : undefined), o)
    return v == null ? null : v
  }
  function setPath(o, p, v) {
    const ks = String(p).split('.'); let a = o
    for (const k of ks.slice(0, -1)) { if (!a[k] || typeof a[k] !== 'object') a[k] = {}; a = a[k] }
    a[ks[ks.length - 1]] = v
  }
  // 占位条目：内容由酒馆自动填入（角色描述、聊天记录等），只能开关和拖动
  const PH = new Set(['worldInfoBefore', 'personaDescription', 'charDescription', 'charPersonality', 'scenario', 'worldInfoAfter', 'dialogueExamples', 'chatHistory'])
  const ROLE = { system: ['系统', 'fa-gear'], user: ['用户', 'fa-user'], assistant: ['AI 助手', 'fa-robot'] }
  const TRIG = [['normal', '正常'], ['continue', '继续'], ['impersonate', 'AI 帮答'], ['swipe', '滑动'], ['regenerate', '重新生成'], ['quiet', '静默']]
  const getTrig = p => (Array.isArray(p.injection_trigger) ? p.injection_trigger : (p.extra && Array.isArray(p.extra.injection_trigger) ? p.extra.injection_trigger : [])).slice()
  const trigText = a => a.length ? a.map(k => (TRIG.find(x => x[0] === k) || [k, k])[1]).join('、') : '全部'
  const roleIco = p => PH.has(p.id) ? ['酒馆自动填入', 'fa-thumbtack'] : (ROLE[p.role] || ROLE.system)

  // ---------- 25.2 规范化和旧格式转换（和柏宝箱的 normalizePresetPromptGroupState 一样） ----------
  function gNorm(st, valid) {
    const seen = new Set()
    st.groups = (Array.isArray(st.groups) ? st.groups : [])
      .filter(g => g && typeof g === 'object' && g.id)
      .map((g, i) => ({ id: String(g.id), name: String(g.name || '未命名分组'), order: Number.isFinite(Number(g.order)) ? Number(g.order) : i, collapsed: Boolean(g.collapsed), enabled: g.enabled !== false }))
      .sort((a, b) => a.order - b.order)
      .filter(g => { if (seen.has(g.id)) return false; seen.add(g.id); return true })
      .map((g, i) => Object.assign(g, { order: i }))
    const ok = new Set(st.groups.map(g => g.id)), out = {}
    for (const [pid, meta] of Object.entries(st.prompts || {})) {
      const gid = meta && meta.groupId
      if (!gid || !ok.has(gid)) continue
      if (valid instanceof Set && !valid.has(pid)) continue
      out[pid] = { groupId: gid }
    }
    st.prompts = out
    return st
  }
  const gHas = st => !!st && st.groups.length > 0 && Object.keys(st.prompts).length > 0
  function gEntries(eg) {
    if (Array.isArray(eg)) return eg
    if (!eg || typeof eg !== 'object') return []
    for (const k of ['groups', 'entries', 'entryGroups', 'items']) if (Array.isArray(eg[k])) return eg[k]
    return []
  }
  // 起止范围格式：组 = 起止两条之间的条目；exclusive 去掉两端
  function gRange(eg, ids) {
    const list = gEntries(eg); if (!list.length || !ids.length) return null
    const valid = new Set(ids), st = { groups: [], prompts: {} }, used = new Set()
    list.forEach((x, i) => {
      if (!x || typeof x !== 'object') return
      const a = ids.indexOf(x.startIdentifier), b = ids.indexOf(x.endIdentifier); if (a < 0 || b < 0) return
      const ex = String(x.mode || 'inclusive').toLowerCase() === 'exclusive'
      const from = Math.min(a, b) + (ex ? 1 : 0), to = Math.max(a, b) - (ex ? 1 : 0); if (from > to) return
      const gid = String(x.id || uid())
      st.groups.push({ id: gid, name: String(x.name || '未命名分组'), order: i, collapsed: true, enabled: true })
      for (const pid of ids.slice(from, to + 1)) { if (!valid.has(pid) || used.has(pid)) continue; used.add(pid); st.prompts[pid] = { groupId: gid } }
    })
    gNorm(st, valid)
    return gHas(st) ? st : null
  }
  // 成员列表格式：组 = 列出的条目
  function gMembers(eg, ids) {
    const list = gEntries(eg); if (!list.length || !ids.length) return null
    const valid = new Set(ids), st = { groups: [], prompts: {} }, used = new Set()
    list.forEach((x, i) => {
      if (!x || typeof x !== 'object' || !Array.isArray(x.memberIdentifiers)) return
      const mem = new Set(x.memberIdentifiers.map(v => String(v || '')).filter(v => valid.has(v) && !used.has(v))); if (!mem.size) return
      const gid = String(x.id || uid())
      st.groups.push({ id: gid, name: String(x.name || '未命名分组'), order: i, collapsed: true, enabled: true })
      for (const pid of ids) { if (!mem.has(pid)) continue; used.add(pid); st.prompts[pid] = { groupId: gid } }
    })
    gNorm(st, valid)
    return gHas(st) ? st : null
  }

  // ---------- 25.3 读取：几处存的分组都读出来，用保存时间最新的那一份 ----------
  // 分组会存在四处：预设文件、酒馆预设管理器里的那份、正在用的设置（oai_settings）、本地备份（P3().gbak）
  // 这个脚本每次保存都写上保存时间（tsAt）。正在用的预设经常读到旧的那份，所以不按位置先后，按时间新旧
  const pmPreset = name => { try { const pm = ctx().getPresetManager('openai'); return pm && pm.getCompletionPresetByName ? pm.getCompletionPresetByName(name) : null } catch (e) { return null } }
  function extOf(d, name, path) {
    const v = getPath(d && d.extensions, path); if (v != null) return v
    return getPath((pmPreset(name) || {}).extensions, path)
  }
  const gBak = () => { const s = P3(); if (!s.gbak || typeof s.gbak !== 'object' || Array.isArray(s.gbak)) s.gbak = {}; return s.gbak }
  const gStamp = v => (v && typeof v === 'object' && isFinite(+v.tsAt)) ? +v.tsAt : 0
  async function oaiExt() { try { const m = await stMod('openai.js'); return m.oai_settings ? m.oai_settings.extensions : null } catch (e) { return null } }
  // 读到的所有分组，新的在前；没有保存时间的排在后面，保持原来的先后
  async function gCands(d, name) {
    const out = [], add = v => { if (v && typeof v === 'object' && !Array.isArray(v)) out.push(v) }
    add(getPath(d && d.extensions, GP))
    add(getPath((pmPreset(name) || {}).extensions, GP))
    if (name === pLoaded()) add(getPath(await oaiExt(), GP))
    const b = gBak()[name]; if (b && b.g) add(b.g)
    return out.map((v, i) => ({ v, i })).sort((a, b) => (gStamp(b.v) - gStamp(a.v)) || (a.i - b.i)).map(x => x.v)
  }
  const gNormOf = (v, valid) => gNorm({ groups: clone(Array.isArray(v.groups) ? v.groups : []), prompts: clone(v.prompts && typeof v.prompts === 'object' ? v.prompts : {}) }, valid)
  // 最可信的一份：有保存时间的用最新的（哪怕是空的，说明你把分组都取消了）；都没有时间时，用第一份有分组的
  async function gBest(d, name, valid) {
    const l = await gCands(d, name)
    const top = l.find(v => gStamp(v)); if (top) return { g: gNormOf(top, valid), had: true, stamped: true }
    for (const v of l) { const g = gNormOf(v, valid); if (gHas(g)) return { g, had: true, stamped: false } }
    return { g: null, had: l.length > 0, stamped: false }
  }
  // 导出用：最新的那一份原样
  async function gLatest(d, name) { const l = await gCands(d, name); return l.length ? clone(l[0]) : null }
  // 返回 { groups, prompts, src: 'bb' 柏宝箱 / 'old' 旧格式 / 'mig' 本地旧分组 / '' 没有, had: 预设里本来就有主格式 }
  async function gLoad(st) {
    const ids = st.d.prompts.map(p => p.id), valid = new Set(ids)
    const best = await gBest(st.d, st.name, valid), had = best.had
    if (best.g && (best.stamped || gHas(best.g))) return Object.assign(best.g, { src: 'bb', had })
    // 主格式没有数据：读旧的 entryGrouping；两种写法都读得出来时让你选
    const eg = extOf(st.d, st.name, GP_OLD)
    if (eg) {
      const c = [['起止范围格式', gRange(eg, ids)], ['成员列表格式', gMembers(eg, ids)]].filter(x => x[1])
      if (c.length === 1) return Object.assign(c[0][1], { src: 'old', had })
      if (c.length > 1) {
        const r = await ask({ title: '选择分组格式', info: '这个预设的旧分组数据，两种格式都能读出来。选一种，保存后会存成柏宝箱的格式。', choose: c.map(x => x[0]) })
        const hit = c.find(x => r && x[0] === r.val) || c[0]
        return Object.assign(hit[1], { src: 'old', had })
      }
    }
    // 这个脚本以前存在本地的分组（按起止两条记）：转换成柏宝箱的格式
    const old = P3().groups[st.name]
    if (Array.isArray(old) && old.length) {
      const g = { groups: [], prompts: {} }, used = new Set()
      old.forEach((x, i) => {
        let a = ids.indexOf(x.from), b = ids.indexOf(x.to); if (a < 0 || b < 0) return
        if (a > b) [a, b] = [b, a]
        const gid = String(x.id || uid())
        g.groups.push({ id: gid, name: String(x.name || '未命名分组'), order: i, collapsed: !x.open, enabled: true })
        for (const pid of ids.slice(a, b + 1)) { if (used.has(pid)) continue; used.add(pid); g.prompts[pid] = { groupId: gid } }
      })
      gNorm(g, valid)
      if (gHas(g)) return Object.assign(g, { src: 'mig', had })
    }
    return { groups: [], prompts: {}, src: '', had }
  }

  // ---------- 25.4 写回：格式和柏宝箱一样（version 1），多一个保存时间 tsAt；没有分组、预设里本来也没有时不写 ----------
  function gPut(st, d) {
    const g = gNorm({ groups: clone(st.g.groups), prompts: clone(st.g.prompts) }, new Set(d.prompts.map(p => p.id)))
    return g.groups.length || st.g.had ? { version: 1, groups: g.groups, prompts: g.prompts, tsAt: Date.now() } : null
  }
  // 同一份分组写进内存里的几份（预设管理器、正在用的设置）和本地备份，刷新后读到的也是这份
  async function gMem(name, g, inUse) {
    const p = pmPreset(name)
    if (p) { if (!p.extensions || typeof p.extensions !== 'object') p.extensions = {}; setPath(p.extensions, GP, clone(g)) }
    if (inUse) {
      try { const m = await stMod('openai.js'); if (m.oai_settings) { if (!m.oai_settings.extensions || typeof m.oai_settings.extensions !== 'object') m.oai_settings.extensions = {}; setPath(m.oai_settings.extensions, GP, clone(g)) } } catch (e) {}
    }
    gBak()[name] = { g: clone(g) }; save()
  }
  // 酒馆助手读出来的预设没有 extensions 时：直接改酒馆预设管理器里的那份，再存一次
  async function pmWriteExt(name, g, inUse) {
    const p = pmPreset(name); if (!p) throw new Error('没在酒馆的预设管理器里找到「' + name + '」')
    if (!p.extensions || typeof p.extensions !== 'object') p.extensions = {}
    setPath(p.extensions, GP, clone(g))
    await post('/api/presets/save', { apiId: 'openai', name, preset: p })
    await gMem(name, g, inUse)
  }
  // 装没装柏宝箱：装了时分组开关由柏宝箱处理
  let bb = null
  async function bbCheck() {
    if (bb !== null) return bb
    try { const r = await fetch('/api/extensions/discover', { headers: hdrs() }), l = await r.json(); bb = Array.isArray(l) && l.some(x => x && /ST-BaiBai-Tools/i.test(String(x.name || ''))) }
    catch (e) { bb = false }
    return bb
  }

  // ==================== 26. 预设列表 ====================
  // ---------- 26.1 读取和操作（都用酒馆助手的接口） ----------
  const pNames = () => { try { return (TH().getPresetNames() || []).slice() } catch (e) { return [] } }
  const pLoaded = () => { try { return TH().getLoadedPresetName() || '' } catch (e) { return '' } }
  const ptagsOf = n => (P3().ptags[n] || []).filter(t => P3().tags.includes(t))
  function pUnique(n) { const all = new Set(pNames()); let x = n + ' 副本', i = 2; while (all.has(x)) x = `${n} 副本 ${i++}`; return x }
  // 改名或删除时，本地记的置顶、标签、分组开关、旧分组、分组备份跟着改
  function pMoveMeta(from, to) {
    const s = P3()
    for (const k of ['pin', 'ptags', 'gpow', 'groups', 'gbak']) { if (s[k] && s[k][from] != null) { if (to) s[k][to] = s[k][from]; delete s[k][from] } }
    save()
  }
  // 导出：优先导出酒馆自己的格式；分组换成最新保存的那一份
  async function pExport(n) {
    let o = pmPreset(n)
    if (!o) { try { o = await TH().getPreset(n) } catch (e) {} }
    if (!o) return toast('没读到这个预设', 'warning')
    o = clone(o)
    try {
      const g = await gLatest(o, n)
      if (g) { if (!o.extensions || typeof o.extensions !== 'object') o.extensions = {}; setPath(o.extensions, GP, g) }
    } catch (e) {}
    dl(n, o)
  }
  async function pCopy(n, data) {
    const nn = pUnique(n)
    await TH().createPreset(nn, clone(data || await TH().getPreset(n)))
    const s = P3(); if (s.ptags[n]) s.ptags[nn] = s.ptags[n].slice()
    const b = gBak()[n]; if (b) gBak()[nn] = clone(b)
    save()
    toast('已复制为「' + nn + '」', 'success')
    return nn
  }
  // 删除：正在用的预设跳过
  async function pDel(list0) {
    const now = pLoaded()
    if (list0.includes(now)) toast('正在用的预设不能删除，已跳过', 'warning')
    const list = list0.filter(n => n !== now); if (!list.length) return false
    const r = await ask({ title: list.length > 1 ? `删除 ${list.length} 个预设` : '删除预设', info: '删除后无法恢复。关掉开关的会保留。', items: list.map(n => ({ n })), no: '保留' })
    if (!r || !r.pick.length) return false
    const fail = []
    for (const n of r.pick) { try { await TH().deletePreset(n); pMoveMeta(n, null) } catch (e) { fail.push(n) } }
    if (fail.length) toast('以下预设没能删除：' + fail.join('、'), 'error', { timeOut: 8000 }); else toast('已删除', 'success')
    later()
    return true
  }
  async function pRename(from, to) {
    to = String(to || '').trim()
    if (!to || to === from) return false
    if (pNames().includes(to)) { toast('已经有同名的预设了', 'warning'); return false }
    try { await TH().renamePreset(from, to) } catch (e) { toast('重命名失败：' + why(e), 'error'); return false }
    pMoveMeta(from, to); toast('已重命名', 'success'); later()
    return true
  }
  async function pNew() {
    const r = await ask({ title: '新建预设', info: '用现在正在用的设置新建一个预设。', input: '', ph: '预设名称', ok: '新建', pri: true })
    if (!r || !r.val) return
    if (pNames().includes(r.val)) return toast('已经有同名的预设了', 'warning')
    await TH().createPreset(r.val, clone(await TH().getPreset('in_use')))
    toast('已新建', 'success'); ylPaint(); yeOpen(r.val)
  }
  // 导入：用酒馆自带的导入。酒馆导入完会直接用上新预设，这里换回导入前在用的那个，再打开新预设的编辑页
  let ylWT = 0
  function pImport() {
    const b = $('#import_oai_preset') || $('#openai_preset_import_file')
    if (!b) return toast('没找到酒馆的导入预设按钮', 'warning')
    const before = new Set(pNames()), was = pLoaded(); b.click()
    let n = 0; clearInterval(ylWT)
    ylWT = setInterval(async () => {
      if (++n > 60 || !lyOn(ylEl())) return clearInterval(ylWT)
      const nw = pNames().find(x => !before.has(x)); if (!nw) return
      clearInterval(ylWT)
      if (was && was !== nw) {
        await wait(600)
        if (pLoaded() !== was) { try { await TH().loadPreset(was) } catch (e) {} }
        later()
      }
      ylPaint(); yeOpen(nw)
    }, 500)
  }

  // ---------- 26.2 标签：手动给预设挂上，数量不限，只存在本地 ----------
  function yTagAdd(inp, after) {
    const n = inp && inp.value.trim(); if (!n) return
    const s = P3(); if (s.tags.includes(n)) return toast('已经有这个标签了', 'info')
    s.tags.push(n); save(); after()
  }
  // 删掉标签：从所有预设上一起去掉
  function yTagDel(n) {
    const s = P3(); s.tags = s.tags.filter(x => x !== n)
    for (const k in s.ptags) s.ptags[k] = s.ptags[k].filter(x => x !== n)
    ylTF.delete(n); save()
  }
  // 标签栏：一行标签加最右边的标签图标；manage 为真时标签右边有 ×，下面展开输入框。x 是这一栏的前缀（lt 列表页 / et 编辑页）
  const yTagHtml = (tags, onF, x, manage) => `<div class="trow"><div class="chips">${tags.map(t => `<button type="button" class="tg${onF(t) ? ' on' : ''}" data-${x}="${esc(t)}"><span class="t">${esc(t)}</span>${manage ? `<span class="x" data-${x}x="${esc(t)}" title="删除这个标签"><i class="fa-solid fa-xmark"></i></span>` : ''}</button>`).join('')
    || '<span class="empty" style="padding:0">还没有标签，点右边的标签图标添加</span>'}</div>
    <button type="button" class="ib${manage ? ' on' : ''}" data-${x}m="1" title="添加和删除标签"><i class="fa-solid fa-tags"></i></button></div>
    ${manage ? `<div class="tbox"><input type="text" class="fi" data-${x}n placeholder="输入标签名，回车添加"><button type="button" class="ib add" data-${x}a="1" title="添加"><i class="fa-solid fa-plus"></i></button></div>` : ''}`

  // ---------- 26.3 列表页：搜索、多选、加号 → 标签栏 → 预设；每行是名字、标签、重命名、导出、复制、删除、置顶、铅笔 ----------
  let ylQ = '', ylMulti = false, ylTM = false, ylRen = ''
  const ylSel = new Set(), ylTF = new Set()
  const ylEl = () => layer('tsy', '', el => {
    el.addEventListener('click', e => safe(ylClick)(e.target))
    el.addEventListener('input', e => { if (e.target.type === 'search') { ylQ = e.target.value; ylPaint() } })
    el.addEventListener('change', e => { if (e.target.matches('[data-ltn]')) yTagAdd(e.target, ylTagPaint) })
    el.addEventListener('focusout', e => { if (e.target.matches && e.target.matches('[data-lren]')) safe(ylRenOk)(e.target) })
  })
  function ylOpen() {
    ylQ = ''; ylMulti = false; ylSel.clear(); ylTF.clear(); ylTM = false; ylRen = ''
    const el = ylEl()
    el.innerHTML = hd('预设') + `<div class="tb"></div>
      <div class="mn btns"><button type="button" data-pm="new"><i class="fa-solid fa-plus"></i>新建预设</button><button type="button" data-pm="imp"><i class="fa-solid fa-file-import"></i>导入预设</button></div>
      <div class="tagbar" data-tb></div><div class="bd" data-lb></div>` + FD
    ylBar(); ylTagPaint(); ylPaint()
    lyOpen(el, ylClose)
  }
  function ylClose() { clearInterval(ylWT); lyClose(ylEl()) }
  function ylBar() {
    const el = ylEl(); el.classList.toggle('multi', ylMulti)
    $('.tb', el).innerHTML = `<input type="search" class="fi" placeholder="搜索预设" value="${esc(ylQ)}">
      <button type="button" class="ib${ylMulti ? ' on' : ''}" data-la="multi" title="多选"><i class="fa-solid fa-list-check"></i></button>
      <button type="button" class="ib del bad" data-la="mdel" title="删除选中的"><i class="fa-solid fa-trash-can"></i></button>
      <button type="button" class="ib add" data-la="add" title="新建或导入预设"><i class="fa-solid fa-plus"></i></button>`
  }
  // 标签栏：点标签筛选（可以多选，挂了任意一个就显示）
  function ylTagPaint() { const b = $('[data-tb]', ylEl()); if (b) b.innerHTML = yTagHtml(P3().tags, t => ylTF.has(t), 'lt', ylTM) }
  // 置顶的排在最前，其余保持酒馆里的顺序
  function ylPaint() {
    const el = D.getElementById('tsy'), l = el && $('[data-lb]', el); if (!l) return
    const q = ylQ.trim().toLowerCase(), now = pLoaded(), pin = P3().pin
    const arr = pNames().filter(n => (!q || n.toLowerCase().includes(q)) && (!ylTF.size || ptagsOf(n).some(t => ylTF.has(t))))
      .map((n, i) => ({ n, i })).sort((a, b) => (!!pin[b.n] - !!pin[a.n]) || a.i - b.i).map(x => x.n)
    l.innerHTML = arr.length ? '<div class="lst">' + arr.map(n => {
      const tg = ptagsOf(n), more = tg.length > 2 ? `<span class="chip">+${tg.length - 2}</span>` : ''
      return `<div class="row${n === now ? ' cur' : ''}" data-n="${esc(n)}">
        <div class="pick" data-pick="1"><span class="ck${ylSel.has(n) ? ' on' : ''}"><i class="fa-solid fa-check"></i></span>
          ${ylRen === n ? `<input type="text" class="fi ren" data-lren value="${esc(n)}">` : `<span class="nm" title="${esc(n)}">${esc(n)}</span>${tg.slice(0, 2).map(t => `<span class="chip">${esc(t)}</span>`).join('')}${more}`}</div>
        <div class="acts">
          <button type="button" class="ab" data-ra="ren" title="重命名"><i class="fa-solid fa-i-cursor"></i></button>
          <button type="button" class="ab" data-ra="exp" title="导出"><i class="fa-solid fa-file-export"></i></button>
          <button type="button" class="ab" data-ra="copy" title="复制"><i class="fa-solid fa-copy"></i></button>
          <button type="button" class="ab" data-ra="del" title="删除"><i class="fa-solid fa-trash-can"></i></button>
          <button type="button" class="ab${pin[n] ? ' on' : ''}" data-ra="pin" title="${pin[n] ? '取消置顶' : '置顶'}"><i class="fa-solid fa-thumbtack"></i></button>
          <button type="button" class="ab" data-ra="edit" title="编辑"><i class="fa-solid fa-pencil"></i></button></div></div>`
    }).join('') + '</div>' : `<div class="empty">${q || ylTF.size ? '没有符合的预设' : '还没有预设'}</div>`
    const i = $('[data-lren]', l); if (i) { i.focus(); i.select() }
  }
  // 列表里的重命名：回车或点别处保存，Esc 取消
  async function ylRenOk(inp) {
    const n = ylRen; if (!n) return
    ylRen = ''
    if (!inp.dataset.cancel) await pRename(n, inp.value)
    ylPaint()
  }
  async function ylClick(t) {
    const el = ylEl(), a = t.closest('[data-la]')
    if (a) {
      const k = a.dataset.la
      if (k === 'multi') { ylMulti = !ylMulti; ylSel.clear(); ylBar(); return ylPaint() }
      if (k === 'add') return void $('.mn', el).classList.toggle('on')
      if (k === 'mdel') {
        if (!ylSel.size) return toast('先勾选要删除的', 'info')
        if (await pDel([...ylSel])) { ylMulti = false; ylSel.clear(); ylBar() }
        return ylPaint()
      }
      return
    }
    const m = t.closest('[data-pm]')
    if (m) { $('.mn', el).classList.remove('on'); return m.dataset.pm === 'new' ? pNew() : pImport() }
    // 标签栏（× 要放在筛选前面判断）
    if (t.closest('[data-ltm]')) { ylTM = !ylTM; ylTagPaint(); const i = $('[data-ltn]', el); if (i) i.focus(); return }
    if (t.closest('[data-lta]')) return yTagAdd($('[data-ltn]', el), () => { ylTagPaint(); const i = $('[data-ltn]', el); if (i) i.focus() })
    const tx0 = t.closest('[data-ltx]'); if (tx0) { yTagDel(tx0.dataset.ltx); ylTagPaint(); return ylPaint() }
    const tf = t.closest('[data-lt]')
    if (tf) { const n = tf.dataset.lt; if (ylTF.has(n)) ylTF.delete(n); else ylTF.add(n); ylTagPaint(); return ylPaint() }
    const row = t.closest('.row[data-n]'); if (!row || t.closest('[data-lren]')) return
    const n = row.dataset.n, ra = t.closest('[data-ra]')
    if (ra) {
      const k = ra.dataset.ra
      if (k === 'ren') { ylRen = n; return ylPaint() }
      if (k === 'exp') return pExport(n)
      if (k === 'copy') { await pCopy(n); return ylPaint() }
      if (k === 'del') { if (await pDel([n])) ylPaint(); return }
      if (k === 'pin') { const s = P3(); if (s.pin[n]) delete s.pin[n]; else s.pin[n] = 1; save(); return ylPaint() }
      if (k === 'edit') return yeOpen(n)
      return
    }
    if (!t.closest('[data-pick]')) return
    if (ylMulti) { if (ylSel.has(n)) ylSel.delete(n); else ylSel.add(n); const ck = $('.ck', row); if (ck) ck.classList.toggle('on', ylSel.has(n)); return }
    // 平时点一行：切换到这个预设；页面不关，不弹提示，高亮跟着换
    await TH().loadPreset(n)
    ylPaint(); later()
  }

  // ---------- 27.1 打开、保存、退出：改动先记在草稿里，点保存或退出时确认保存，才写进预设 ----------
  // ys = { name, d 草稿, g 分组, route 分组读写走哪条路, dirty, fold, q 条目搜索, gm 分组模式, gp 分组选的第一条, st 缝预设, ren 正在重命名, tm 标签管理,
  //        aq / bq / pq 缝预设三个搜索, pick 来源列表开没开, src 来源, bitems 来源的条目, bsel 选中的来源条目（多选）, bgs 来源的分组, bop 展开的来源分组 }
  let ys = null, yTokT = 0, yTold = false
  const yeEl = () => layer('tsy-ed', '', el => {
    el.addEventListener('click', e => { if (!e.target.closest('.nat')) safe(yeClick)(e.target) })
    for (const t of ['input', 'change']) el.addEventListener(t, yeInput)
    el.addEventListener('focusout', e => { if (e.target.matches && e.target.matches('[data-eren]')) safe(yeRenOk)(e.target) })
    el.addEventListener('pointerdown', yeDown)
  })
  async function yeOpen(name) {
    // 正在用的预设：读酒馆里现在的状态（没保存的改动也算）
    let d
    try { d = clone(await TH().getPreset(name === pLoaded() ? 'in_use' : name)) } catch (e) { return toast('读不出这个预设：' + why(e), 'error') }
    if (!d || !Array.isArray(d.prompts)) return toast('这个预设没有提示词条目，可能不是聊天补全的预设', 'warning')
    const st = { name, d, route: 'extensions' in d ? 'th' : 'pm', dirty: false, fold: false, q: '', gm: false, gp: null, st: false, ren: false, tm: false,
      aq: '', bq: '', pq: '', pick: false, src: null, bitems: [], bsel: new Set(), bgs: [], bop: new Set() }
    await bbCheck()
    st.g = await gLoad(st)
    ys = st
    if (!yTold) {
      yTold = true
      toast(`分组存在预设的 extensions.${GP} 里，读写走${st.route === 'th' ? '本扩展内置的预设转换（酒馆原生接口）' : '酒馆的预设管理器（getPresetManager）'}，本地另存一份备份。`
        + (bb ? '检测到柏宝箱，分组开关由柏宝箱处理。' : '没检测到柏宝箱，关掉分组会把组里的条目一起关掉。'), 'info', { timeOut: 10000 })
    }
    if (st.g.src === 'old') toast('读到旧版的 entryGrouping 分组，保存后会存成柏宝箱的格式', 'info', { timeOut: 8000 })
    if (st.g.src === 'mig') toast('读到这个脚本以前的分组，保存后会存进预设，用柏宝箱的格式', 'info', { timeOut: 8000 })
    const el = yeEl()
    el.className = 'tsw'
    // 「更多设置」折叠栏里放的是酒馆原来的预设参数
    el.innerHTML = hd('编辑预设') + `<div class="top" data-top></div>
      <div class="norm">
        <div class="fold"><div class="fh" data-fold><i class="fa-solid fa-sliders"></i>更多设置<i class="fa-solid fa-chevron-right ch"></i></div><div class="fb"><div class="nat" data-nat></div></div></div>
        <div class="tagbar" data-etag></div>
        <div class="tb"><input type="search" class="fi" data-eq placeholder="搜索预设条目"><button type="button" class="ib" data-ea="grp" title="分组"><i class="fa-solid fa-layer-group"></i></button>
          <button type="button" class="ib add" data-ea="add" title="新建条目"><i class="fa-solid fa-plus"></i></button></div>
        <div class="bd" data-pl></div></div>
      <div class="stw"></div>` + FD
    yeTop(); yeNat(); yeTagPaint(); yePaint()
    lyOpen(el, yeBack)
  }
  function yeClose() {
    const el = yeEl()
    giveBack('tsy'); ys = null
    lyClose(el, () => { if (!lyOn(el)) el.innerHTML = '' })
    ylPaint()
  }
  async function yeBack() {
    if (!ys) return yeClose()
    if (ys.st) return yStitch()
    if (ys.dirty) {
      const r = await askSave(`「${ys.name}」有改动还没保存。`)
      if (r === 'stay') return
      if (r === 'save' && !(await yeSave())) return
    }
    yeClose()
  }
  // 保存：正在用的预设，参数用酒馆里现在的（更多设置里改过的也算进去），同时更新正在用的设置
  // 分组：预设文件、预设管理器里的那份、正在用的设置、本地备份四处都写同一份（带保存时间），刷新后不会读到旧的
  async function yeSave() {
    if (!ys) return false
    try {
      gOrder()
      const d = clone(ys.d), inUse = ys.name === pLoaded(), g = gPut(ys, d)
      if (ys.route === 'th') { if (g) { if (!d.extensions || typeof d.extensions !== 'object') d.extensions = {}; setPath(d.extensions, GP, g) } }
      else delete d.extensions
      if (inUse) {
        try { d.settings = (await TH().getPreset('in_use')).settings } catch (e) {}
        await TH().replacePreset('in_use', d, { render: 'immediate' })
      }
      await TH().replacePreset(ys.name, d)
      if (g) { if (ys.route === 'pm') await pmWriteExt(ys.name, g, inUse); else await gMem(ys.name, g, inUse) }
      if (g) ys.g.had = true
      // 本地的旧分组已经存进预设，删掉
      if (ys.g.src === 'mig') { delete P3().groups[ys.name]; save(); ys.g.src = 'bb' }
      ys.dirty = false; yeTop(); toast('已保存', 'success')
      return true
    } catch (e) { toast('保存失败：' + why(e), 'error', { timeOut: 8000 }); return false }
  }
  const yDirty = () => { if (!ys) return; ys.dirty = true; yeTop() }

  // ---------- 27.2 顶部一行、预设设置折叠栏、标签一行 ----------
  // 顶部：名字（重命名时变成输入框）、token 数（开着的条目加起来）、保存、复制、重命名、删除、缝预设
  function yeTop() {
    const el = ys && $('[data-top]', yeEl()); if (!el) return
    el.innerHTML = `<div class="tx">${ys.ren ? `<input type="text" class="fi ren" data-eren value="${esc(ys.name)}">` : `<span class="nm" title="${esc(ys.name)}">${esc(ys.name)}</span>`}
        <span class="sm"><span data-tok>…</span> tokens${ys.name === pLoaded() ? ' · 正在用' : ''}${ys.dirty ? ' · 有改动没保存' : ''}</span></div>
      <button type="button" class="ib${ys.dirty ? ' on' : ''}" data-ea="save" title="保存"><i class="fa-solid fa-floppy-disk"></i></button>
      <button type="button" class="ib" data-ea="copy" title="复制"><i class="fa-solid fa-copy"></i></button>
      <button type="button" class="ib" data-ea="ren" title="重命名"><i class="fa-solid fa-i-cursor"></i></button>
      <button type="button" class="ib bad" data-ea="del" title="删除"><i class="fa-solid fa-trash-can"></i></button>
      <button type="button" class="ib hl" data-ea="st" title="缝预设"><i class="fa-solid fa-puzzle-piece"></i></button>`
    if (ys.ren) { const i = $('[data-eren]', el); if (i) { i.focus(); i.select() } }
    // 分组关掉时，组里的条目不算
    clearTimeout(yTokT)
    yTokT = setTimeout(async () => {
      const st = ys, b = $('[data-tok]', yeEl()); if (!st || !b) return
      const n = await tokens(st.d.prompts.filter(p => pOn(p) && p.content).map(p => p.content).join('\n'))
      if (ys === st) b.textContent = n == null ? '—' : String(n)
    }, 300)
  }
  // 预设设置折叠栏：只有正在用的预设，才能在这里调参数（温度、上下文长度等）
  function yeNat() {
    const nat = ys && $('[data-nat]', yeEl()); if (!nat) return
    if (ys.name === pLoaded()) {
      if (nat.children.length) return
      const lp = $('#left-nav-panel'), src = lp && ($('.scrollableInner', lp) || lp)
      if (!src) { nat.innerHTML = '<div class="empty">没找到酒馆的预设设置</div>'; return }
      ;[...src.children].forEach(ch => { if (!ch.matches('.drag-grabber, #left-nav-panelheader, #lm_button_panel_pin_div')) take(ch, nat, 'tsy') })
      return
    }
    nat.innerHTML = '<div class="empty">只有正在用的预设，才能在这里调参数。</div><div class="btns"><button type="button" data-ea="load">切换到这个预设</button></div>'
  }
  // 标签一行：点标签给这个预设挂上或取下（马上存在本地）；点标签图标管理标签
  function yeTagPaint() {
    const el = ys && $('[data-etag]', yeEl()); if (!el) return
    const mine = P3().ptags[ys.name] || []
    el.innerHTML = yTagHtml(P3().tags, t => mine.includes(t), 'et', ys.tm)
  }
  async function yeRenOk(inp) {
    if (!ys || !ys.ren) return
    ys.ren = false
    if (!inp.dataset.cancel && await pRename(ys.name, inp.value)) ys.name = inp.value.trim()
    yeTop(); yeTagPaint()
  }
  async function yeDelete() {
    if (ys.name === pLoaded()) return toast('正在用的预设不能删除，请先切换到别的预设', 'warning')
    const r = await ask({ title: '删除预设', info: `要删除「${ys.name}」。删除后无法恢复。`, no: '保留' })
    if (!r) return
    try { await TH().deletePreset(ys.name); pMoveMeta(ys.name, null) } catch (e) { return toast('删除失败：' + why(e), 'error') }
    ys.dirty = false; yeClose(); toast('已删除', 'success')
  }

  // ---------- 27.3 分组：每个组显示在它第一条的位置，组里的条目连在一起；没有条目的组放在最后 ----------
  const gOf = id => ((ys.g.prompts[id] || {}).groupId) || ''
  const grpOf = id => ys.g.groups.find(x => x.id === id)
  const pOn = p => !!p.enabled && (!gOf(p.id) || (grpOf(gOf(p.id)) || {}).enabled !== false)
  function blocks() {
    const out = [], seen = new Map()
    for (const p of ys.d.prompts) {
      const g = grpOf(gOf(p.id))
      if (!g) { out.push({ p }); continue }
      let b = seen.get(g.id); if (!b) { b = { g, items: [] }; seen.set(g.id, b); out.push(b) }
      b.items.push(p)
    }
    for (const g of ys.g.groups) if (!seen.has(g.id)) out.push({ g, items: [] })
    return out
  }
  // 组的 order 按显示顺序重新编号
  function gOrder() { if (!ys) return; const ids = blocks().filter(b => b.g).map(b => b.g.id); ys.g.groups.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)).forEach((g, i) => { g.order = i }) }
  // 条目按显示的顺序重新排
  function reorder(ids) {
    const m = new Map(ys.d.prompts.map(p => [p.id, p]))
    ys.d.prompts = ids.map(i => m.get(i)).filter(Boolean).concat(ys.d.prompts.filter(p => !ids.includes(p.id)))
  }
  // 分组开关：装了柏宝箱时只记开关，发送时由柏宝箱跳过；没装时把组里的条目一起关掉，重新打开时恢复
  function gPower(g, v) {
    g.enabled = v
    if (!bb) {
      const s = P3(), m = (s.gpow[ys.name] = s.gpow[ys.name] || {}), mem = ys.d.prompts.filter(p => gOf(p.id) === g.id)
      if (!v) { m[g.id] = {}; mem.forEach(p => { m[g.id][p.id] = !!p.enabled; p.enabled = false }) }
      else { const sn = m[g.id]; mem.forEach(p => { p.enabled = sn && p.id in sn ? sn[p.id] : true }); delete m[g.id] }
      save()
    }
    yDirty(); yePaint()
  }
  // 分组：点两条，这两条和中间的条目（按现在显示的顺序）归进一个新组；已经在别的组里的也移过来
  async function grpPick(id) {
    if (!ys.gp) { ys.gp = id; return yePaint() }
    if (ys.gp === id) { ys.gp = null; return yePaint() }
    const ids = $$('[data-pl] .ul .pr[data-id]', yeEl()).map(x => x.dataset.id), a = ids.indexOf(ys.gp), b = ids.indexOf(id)
    const pick = ids.slice(Math.min(a, b), Math.max(a, b) + 1)
    const r = await ask({ title: '新建分组', info: `把 ${pick.length} 条条目分成一组。已经在别的分组里的条目会移到这一组。`, input: '', ph: '分组名称', ok: '保存', pri: true })
    if (r && r.val) {
      const g = { id: uid(), name: r.val, order: ys.g.groups.length, collapsed: false, enabled: true }
      ys.g.groups.push(g); pick.forEach(x => { ys.g.prompts[x] = { groupId: g.id } })
      reorder(ids)
      // 被搬空的组删掉
      const used = new Set(Object.values(ys.g.prompts).map(x => x.groupId)); ys.g.groups = ys.g.groups.filter(x => used.has(x.id))
      gOrder(); yDirty(); toast('已分组', 'success')
    }
    ys.gm = false; ys.gp = null; yePaint()
  }
  async function gRename(g) {
    const r = await ask({ title: '重命名分组', input: g.name, ph: '分组名称', ok: '确定', pri: true })
    if (r && r.val && r.val !== g.name) { g.name = r.val; yDirty(); yePaint() }
  }
  // 取消分组：只解散这个组，条目保留
  function gUngroup(g) {
    for (const k of Object.keys(ys.g.prompts)) if (ys.g.prompts[k].groupId === g.id) delete ys.g.prompts[k]
    ys.g.groups = ys.g.groups.filter(x => x !== g)
    const pw = P3().gpow[ys.name]; if (pw && pw[g.id]) { delete pw[g.id]; save() }
    gOrder(); yDirty(); yePaint(); toast('已取消分组', 'success')
  }

  // ---------- 27.4 条目列表：拖动、名字、复制、删除、铅笔、开关；组头是折叠箭头、组名、条目数、重命名、取消分组、开关 ----------
  // 身份图标去掉了，名字能显示得更长
  function prRow(p, show) {
    const ph = PH.has(p.id)
    return `<div class="pr${p.enabled ? '' : ' off'}" data-id="${esc(p.id)}"${show ? '' : ' hidden'}>
      <span class="grip" data-grip title="按住拖动排序，拖进组里就归进那个组"><i class="fa-solid fa-grip-lines"></i></span>
      <span class="ck${ys.gp === p.id ? ' on' : ''}"><i class="fa-solid fa-check"></i></span>
      <span class="nm" title="${esc((p.name || p.id) + (ph ? '（酒馆自动填入）' : ''))}">${esc(p.name || p.id)}</span>
      ${ph ? '' : `<button type="button" class="ab" data-ra="copy" title="复制"><i class="fa-solid fa-copy"></i></button>
      <button type="button" class="ab" data-ra="del" title="删除"><i class="fa-solid fa-trash-can"></i></button>
      <button type="button" class="ab" data-ra="edit" title="编辑"><i class="fa-solid fa-pencil"></i></button>`}
      ${SW('data-sw', p.enabled)}</div>`
  }
  function yePaint() {
    const el = yeEl(), l = ys && $('[data-pl]', el); if (!l) return
    el.classList.toggle('gm', ys.gm); el.classList.toggle('srch', !!ys.q.trim())
    const gb = $('[data-ea="grp"]', el); if (gb) gb.classList.toggle('on', ys.gm)
    const q = ys.q.trim().toLowerCase(), hit = p => !q || ((p.name || p.id) + ' ' + (p.content || '')).toLowerCase().includes(q)
    let h = ys.gm ? `<div class="empty">${ys.gp ? '再点一条，这两条和中间的条目会分成一组' : '点两条条目，这两条和中间的条目会分成一组'}</div>` : ''
    h += '<div class="ul">'
    for (const b of blocks()) {
      if (b.p) { h += prRow(b.p, hit(b.p)); continue }
      if (q && !b.items.some(hit)) continue
      const g = b.g, onG = g.enabled !== false
      h += `<div class="gb${!g.collapsed || q ? ' op' : ''}${onG ? '' : ' off'}" data-gid="${esc(g.id)}">
        <div class="gh"><i class="fa-solid fa-chevron-right ch"></i><span class="t" title="${esc(g.name)}">${esc(g.name)}</span><span class="c">${b.items.length}</span>
          <button type="button" class="ab" data-gr title="重命名"><i class="fa-solid fa-i-cursor"></i></button>
          <button type="button" class="ab" data-gx title="取消分组（不删条目）"><i class="fa-solid fa-object-ungroup"></i></button>
          ${SW('data-gsw', onG)}</div>
        <div class="gc">${b.items.map(p => prRow(p, hit(p))).join('')}</div></div>`
    }
    h += '</div>'
    l.innerHTML = ys.d.prompts.length ? h : '<div class="empty">这个预设还没有条目，点加号新建</div>'
  }
  async function entryDel(id) {
    const p = ys.d.prompts.find(x => x.id === id); if (!p) return
    const r = await ask({ title: '删除条目', info: `要删除「${p.name || p.id}」。点保存之前，退出时选「不保存」还能恢复。` })
    if (!r) return
    ys.d.prompts = ys.d.prompts.filter(x => x !== p); delete ys.g.prompts[id]; yDirty(); yePaint()
  }
  // 复制：放在原条目下面，在同一个组里
  function entryCopy(id) {
    const i = ys.d.prompts.findIndex(x => x.id === id); if (i < 0) return
    const np = Object.assign(clone(ys.d.prompts[i]), { id: uid(), name: (ys.d.prompts[i].name || '') + ' 副本' })
    ys.d.prompts.splice(i + 1, 0, np)
    const gid = gOf(id); if (gid) ys.g.prompts[np.id] = { groupId: gid }
    yDirty(); yePaint()
  }
  async function yeClick(t) {
    if (!ys) return
    const el = yeEl(), a = t.closest('[data-ea]')
    if (a) {
      const k = a.dataset.ea
      if (k === 'save') return yeSave()
      if (k === 'copy') { await pCopy(ys.name, ys.d); return ylPaint() }
      if (k === 'ren') { ys.ren = true; return yeTop() }
      if (k === 'del') return yeDelete()
      if (k === 'st') return yStitch()
      if (k === 'grp') { ys.gm = !ys.gm; ys.gp = null; return yePaint() }
      if (k === 'add') return ypOpen(null)
      if (k === 'load') { await TH().loadPreset(ys.name); later(); yeTop(); $('[data-nat]', el).innerHTML = ''; return yeNat() }
      return
    }
    if (t.closest('[data-eren]')) return
    if (t.closest('[data-fold]')) { ys.fold = !ys.fold; return void $('.fold', el).classList.toggle('op', ys.fold) }
    // 标签一行（× 要放在挂标签前面判断）
    if (t.closest('[data-etm]')) { ys.tm = !ys.tm; yeTagPaint(); const i = $('[data-etn]', el); if (i) i.focus(); return }
    if (t.closest('[data-eta]')) return yTagAdd($('[data-etn]', el), () => { yeTagPaint(); const i = $('[data-etn]', el); if (i) i.focus() })
    const tx0 = t.closest('[data-etx]'); if (tx0) { yTagDel(tx0.dataset.etx); return yeTagPaint() }
    const tg = t.closest('[data-et]')
    if (tg) { const s = P3(), n = tg.dataset.et, l = (s.ptags[ys.name] = (s.ptags[ys.name] || []).slice()), i = l.indexOf(n); if (i < 0) l.push(n); else l.splice(i, 1); save(); return yeTagPaint() }
    if (ys.st) return yStClick(t)
    // 组头：点开关、重命名、取消分组以外的地方，展开或收起
    const gh = t.closest('.gh')
    if (gh) {
      if (t.closest('.ts-sw')) return
      const g = grpOf(gh.parentElement.dataset.gid); if (!g) return
      if (t.closest('[data-gr]')) return gRename(g)
      if (t.closest('[data-gx]')) return gUngroup(g)
      g.collapsed = !g.collapsed; return void gh.parentElement.classList.toggle('op', !g.collapsed)
    }
    const row = t.closest('.pr[data-id]'); if (!row || t.closest('.ts-sw, [data-grip]')) return
    const id = row.dataset.id
    if (ys.gm) return grpPick(id)
    const ra = t.closest('[data-ra]'); if (!ra) return
    if (ra.dataset.ra === 'copy') return entryCopy(id)
    if (ra.dataset.ra === 'del') return entryDel(id)
    if (ra.dataset.ra === 'edit') return ypOpen(id)
  }
  function yeInput(e) {
    const t = e.target
    if (!ys || t.closest('.nat')) return
    if (t.matches('[data-eq]')) { ys.q = t.value; return yePaint() }
    if (t.matches('[data-aq]')) { ys.aq = t.value; return yAPaint() }
    if (t.matches('[data-bq]')) { ys.bq = t.value; return yBPaint() }
    if (t.matches('[data-pq]')) { ys.pq = t.value; return yPickPaint() }
    if (e.type !== 'change') return
    if (t.matches('[data-etn]')) return yTagAdd(t, yeTagPaint)
    if (t.matches('[data-gsw]')) { const g = grpOf(t.closest('[data-gid]').dataset.gid); if (g) gPower(g, t.checked); return }
    if (t.matches('[data-sw]')) {
      const p = ys.d.prompts.find(x => x.id === t.closest('[data-id]').dataset.id); if (!p) return
      p.enabled = t.checked; t.closest('.pr').classList.toggle('off', !p.enabled); yDirty()
    }
  }

  // ---------- 27.5 拖动：按住三道横线上下拖；拖到组里的条目或组头上就归进那个组，拖到最下面就移出分组；搜索时不能拖 ----------
  // 编辑预设和缝预设的左边共用这一套：ul 是条目所在的列表，after 是松手后重画的函数
  function grpDrag(e, it, ul, after) {
    dragBegin(e, it, {
      move(y) {
        $$('.gb.drop', ul).forEach(x => x.classList.remove('drop'))
        const tg = $$('.pr[data-id], .gh', ul).filter(o => o !== it && o.offsetParent !== null)
        for (const o of tg) {
          const r = o.getBoundingClientRect(); if (y <= r.top || y >= r.bottom) continue
          if (o.classList.contains('gh')) {
            const gb = o.parentElement, g = grpOf(gb.dataset.gid); if (g) g.collapsed = false
            gb.classList.add('op', 'drop'); $('.gc', gb).prepend(it)
          } else o.parentElement.insertBefore(it, y < r.top + r.height / 2 ? o : o.nextSibling)
          return
        }
        const last = tg[tg.length - 1]
        if (last && y > last.getBoundingClientRect().bottom) ul.appendChild(it)
      },
      done() {
        $$('.gb.drop', ul).forEach(x => x.classList.remove('drop'))
        const rows = $$('.pr[data-id]', ul)
        rows.forEach(r => { const gb = r.closest('.gb'); if (gb) ys.g.prompts[r.dataset.id] = { groupId: gb.dataset.gid }; else delete ys.g.prompts[r.dataset.id] })
        reorder(rows.map(r => r.dataset.id))
        const go = $$('.gb', ul).map(x => x.dataset.gid)
        ys.g.groups.sort((a, b) => go.indexOf(a.id) - go.indexOf(b.id)).forEach((g, i) => { g.order = i })
        yDirty(); after()
      },
    })
  }
  function yeDown(e) {
    const g = e.target.closest && e.target.closest('[data-grip]'); if (!g || !ys) return
    if (ys.st ? ys.aq.trim() : (ys.q.trim() || ys.gm)) return
    const it = g.closest('.pr[data-id]'), ul = it && it.closest('.ul'); if (!ul) return
    grpDrag(e, it, ul, ys.st ? yAPaint : yePaint)
  }

  // ---------- 27.6 缝预设：左边是正在编辑的预设，右边选别的预设或世界书；两边都按分组显示 ----------
  // 先点右边的条目（可以多选，组头的双勾全选一组），再点左边的一条：选中的条目按顺序插到它下面，放进它所在的分组
  // 右边没有勾选框，选中的条目用主题色淡底表示（见 2.17）
  function yStitch() {
    const el = yeEl()
    ys.st = !ys.st; ys.bsel = new Set(); ys.pick = false
    el.classList.toggle('st', ys.st)
    const w = $('.stw', el)
    if (!ys.st) { w.innerHTML = ''; return yePaint() }
    w.innerHTML = `<div class="sg">
      <div class="col"><div class="cap" title="${esc(ys.name)}">A · ${esc(ys.name)}</div><input type="search" class="fi" data-aq placeholder="搜索条目" value="${esc(ys.aq)}">
        <div class="sgd note" data-sgd></div><div class="lst" data-al></div></div>
      <div class="col"><button type="button" class="ddb" data-src><span data-sn>选择预设或世界书</span><i class="fa-solid fa-chevron-down"></i></button><div class="pkb" data-pkb hidden></div>
        <input type="search" class="fi" data-bq placeholder="搜索条目" value="${esc(ys.bq)}"><div class="lst" data-bl></div></div></div>`
    yAPaint(); yGuide()
    const first = pNames().find(n => n !== ys.name)
    if (!ys.src && first) ySrcLoad('p', first); else { ySrcName(); yBPaint() }
  }
  // 左边搜索框下面的引导：没选的时候是第一步，选了以后是第二步
  function yGuide() {
    const g = ys && $('[data-sgd]', yeEl()); if (!g) return
    const n = ys.bsel.size
    g.classList.toggle('on', n > 0)
    g.textContent = n
      ? `已选 ${n} 条。第二步：点左边的一条，选中的条目会按顺序插到它下面。再点右边已选的条目可以取消。`
      : '第一步：点右边要复制的条目，可以选多条，组头的双勾可以全选一组。按住左边的三道横线可以拖动排序。'
  }
  // 左边：正在编辑的预设，按分组显示，组可以折叠
  function yAPaint() {
    const l = ys && $('[data-al]', yeEl()); if (!l) return
    const q = ys.aq.trim().toLowerCase(), hit = p => !q || ((p.name || p.id) + ' ' + (p.content || '')).toLowerCase().includes(q)
    const row = p => `<div class="pr ar${p.enabled ? '' : ' off'}" data-id="${esc(p.id)}"${hit(p) ? '' : ' hidden'}>
      <span class="grip" data-grip><i class="fa-solid fa-grip-lines"></i></span><span class="nm" title="${esc(p.name || p.id)}">${esc(p.name || p.id)}</span></div>`
    let h = '<div class="ul">'
    for (const b of blocks()) {
      if (b.p) { h += row(b.p); continue }
      if (q && !b.items.some(hit)) continue
      const g = b.g
      h += `<div class="gb${!g.collapsed || q ? ' op' : ''}${g.enabled === false ? ' off' : ''}" data-gid="${esc(g.id)}">
        <div class="gh"><i class="fa-solid fa-chevron-right ch"></i><span class="t" title="${esc(g.name)}">${esc(g.name)}</span><span class="c">${b.items.length}</span></div>
        <div class="gc">${b.items.map(row).join('')}</div></div>`
    }
    h += '</div>'
    l.innerHTML = ys.d.prompts.length ? h : '<div class="empty">没有条目</div>'
  }
  // 右边：来源的条目，可以多选；来源是预设时按它的分组显示（组默认收起），世界书没有分组
  function yBPaint() {
    const l = ys && $('[data-bl]', yeEl()); if (!l) return
    if (!ys.src) { l.innerHTML = '<div class="empty">先在上面选一个预设或世界书</div>'; return }
    if (!ys.bitems.length) { l.innerHTML = '<div class="empty">没有可以复制的条目</div>'; return }
    const q = ys.bq.trim().toLowerCase(), hit = x => !q || (x.name + ' ' + x.content).toLowerCase().includes(q)
    if (q && !ys.bitems.some(hit)) { l.innerHTML = '<div class="empty">没有符合的条目</div>'; return }
    const on = x => ys.bsel.has(x.i)
    const row = x => `<div class="br${on(x) ? ' on' : ''}" data-i="${x.i}"${hit(x) ? '' : ' hidden'}><span class="nm" title="${esc(x.name)}">${esc(x.name)}</span></div>`
    const gids = new Set(ys.bgs.map(g => g.id)), seen = new Map(), out = []
    for (const x of ys.bitems) {
      const gid = x.g && gids.has(x.g) ? x.g : ''
      if (!gid) { out.push({ x }); continue }
      let b = seen.get(gid); if (!b) { b = { gid, items: [] }; seen.set(gid, b); out.push(b) }
      b.items.push(x)
    }
    let h = '<div class="ul">'
    for (const b of out) {
      if (b.x) { h += row(b.x); continue }
      if (q && !b.items.some(hit)) continue
      const g = ys.bgs.find(y => y.id === b.gid), all = b.items.every(on)
      h += `<div class="gb${ys.bop.has(b.gid) || q ? ' op' : ''}" data-bg="${esc(b.gid)}">
        <div class="gh"><i class="fa-solid fa-chevron-right ch"></i><span class="t" title="${esc(g.name)}">${esc(g.name)}</span><span class="c">${b.items.length}</span>
          <button type="button" class="ab${all ? ' on' : ''}" data-bga="${esc(b.gid)}" title="${all ? '取消全选' : '全选这一组'}"><i class="fa-solid fa-check-double"></i></button></div>
        <div class="gc">${b.items.map(row).join('')}</div></div>`
    }
    l.innerHTML = h + '</div>'
  }
  function ySrcName() { const s = ys && $('[data-sn]', yeEl()); if (s && ys.src) s.textContent = (ys.src.t === 'p' ? '预设 · ' : '世界书 · ') + ys.src.n }
  // 来源列表：预设和世界书都能搜索
  function yPickPaint() {
    const b = ys && $('[data-pkb]', yeEl()); if (!b) return
    b.hidden = !ys.pick; if (!ys.pick) { b.innerHTML = ''; return }
    const q = ys.pq.trim().toLowerCase(), f = n => !q || n.toLowerCase().includes(q)
    const it = (t, n) => `<div class="pk${ys.src && ys.src.t === t && ys.src.n === n ? ' on' : ''}" data-pt="${t}" data-pk="${esc(n)}" title="${esc(n)}"><i class="fa-solid ${t === 'p' ? 'fa-sliders' : 'fa-book'}"></i>${esc(n)}</div>`
    const ps = pNames().filter(n => n !== ys.name && f(n)).map(n => it('p', n)), ws = wbNames().filter(f).map(n => it('w', n))
    const had = !!$('[data-pq]', b)
    if (!had) b.innerHTML = `<input type="search" class="fi" data-pq placeholder="搜索预设和世界书" value="${esc(ys.pq)}"><div data-pkl></div>`
    $('[data-pkl]', b).innerHTML = (ps.join('') + ws.join('')) || '<div class="empty">没有符合的</div>'
    if (!had) $('[data-pq]', b).focus()
  }
  // 读来源：预设连它的分组一起读（和编辑预设一样，用保存时间最新的那一份）
  async function ySrcLoad(t, n) {
    ys.src = { t, n }; ys.bsel = new Set(); ys.bitems = []; ys.bgs = []; ys.bop = new Set()
    ySrcName(); yBPaint(); yGuide()
    const st = ys
    try {
      if (t === 'p') {
        const d = await TH().getPreset(n)
        const list = ((d && d.prompts) || []).concat((d && d.prompts_unused) || []).filter(p => p && !PH.has(p.id))
        let g = null
        try { g = (await gBest(d, n, new Set(list.map(p => p.id)))).g } catch (e) {}
        st.bgs = g ? g.groups : []
        st.bitems = list.map((p, i) => ({ i, id: p.id, name: p.name || p.id, content: p.content || '', role: p.role || 'system', g: g && g.prompts[p.id] ? g.prompts[p.id].groupId : '' }))
      } else {
        const list = await TH().getWorldbook(n)
        st.bitems = (list || []).map((x, i) => ({ i, name: x.name || x.comment || ('条目 ' + x.uid), content: x.content || '', role: 'system', g: '' }))
      }
    } catch (e) { toast('读不出来：' + why(e), 'error') }
    if (ys === st) yBPaint()
  }
  function yStClick(t) {
    if (t.closest('[data-src]')) { ys.pick = !ys.pick; return yPickPaint() }
    const pk = t.closest('[data-pk]')
    if (pk) { ys.pick = false; yPickPaint(); return ySrcLoad(pk.dataset.pt, pk.dataset.pk) }
    // 右边组头的双勾：全选或取消这一组
    const ga = t.closest('[data-bga]')
    if (ga) {
      const items = ys.bitems.filter(x => x.g === ga.dataset.bga), all = items.every(x => ys.bsel.has(x.i))
      items.forEach(x => { if (all) ys.bsel.delete(x.i); else ys.bsel.add(x.i) })
      yBPaint(); return yGuide()
    }
    // 组头：展开或收起（右边记在 bop，左边记在分组的 collapsed）
    const gh = t.closest('.gh')
    if (gh) {
      const gb = gh.parentElement
      if (gb.dataset.bg) { const k = gb.dataset.bg; if (ys.bop.has(k)) ys.bop.delete(k); else ys.bop.add(k); return void gb.classList.toggle('op', ys.bop.has(k)) }
      const g = grpOf(gb.dataset.gid); if (!g) return
      g.collapsed = !g.collapsed; return void gb.classList.toggle('op', !g.collapsed)
    }
    // 右边的条目：点一下选中，再点取消
    const b = t.closest('.br[data-i]')
    if (b) {
      const i = +b.dataset.i
      if (ys.bsel.has(i)) ys.bsel.delete(i); else ys.bsel.add(i)
      b.classList.toggle('on', ys.bsel.has(i))
      return yGuide()
    }
    // 左边的条目：把右边选中的按顺序插到它下面，放进它所在的分组
    const a = t.closest('.ar[data-id]')
    if (a && !t.closest('[data-grip]')) {
      if (!ys.bsel.size) return toast('先点右边要复制的条目', 'info')
      const tid = a.dataset.id, gid = gOf(tid), at = ys.d.prompts.findIndex(p => p.id === tid)
      const added = ys.bitems.filter(x => ys.bsel.has(x.i))
        .map(x => ({ id: uid(), name: x.name, enabled: true, role: x.role || 'system', position: { type: 'relative' }, content: x.content }))
      ys.d.prompts.splice(at + 1, 0, ...added)
      if (gid) added.forEach(np => { ys.g.prompts[np.id] = { groupId: gid } })
      ys.bsel = new Set(); yDirty(); yAPaint(); yBPaint(); yGuide()
      for (const np of added) {
        const nr = $(`.ar[data-id="${W.CSS.escape(np.id)}"]`, yeEl())
        if (nr) { nr.classList.add('flash'); setTimeout(() => nr.classList.remove('flash'), 800) }
      }
      toast(`已缝入 ${added.length} 条`, 'success')
    }
  }

  // ---------- 27.7 编辑预设条目：名称、身份、触发器、位置、提示词；点 × 时有改动就先问是否保存 ----------
  // yp = { isNew, p 条目的副本, dirty, trig }；保存只写进草稿，回到编辑预设页再保存预设
  let yp = null, ypT = 0
  const ypEl = () => layer('tsy-pe', '', el => {
    el.addEventListener('click', e => ypClick(e.target))
    for (const t of ['input', 'change']) el.addEventListener(t, ypInput)
  })
  function ypOpen(id) {
    const src = id ? ys.d.prompts.find(x => x.id === id) : { id: uid(), name: '新条目', enabled: true, role: 'system', position: { type: 'relative' }, content: '' }
    if (!src) return
    const p = clone(src); if (!p.position) p.position = { type: 'relative' }
    yp = { isNew: !id, p, dirty: !id, trig: getTrig(p) }
    const inChat = p.position.type === 'in_chat', el = ypEl()
    el.innerHTML = hd(id ? '编辑预设条目' : '新建预设条目') + `<div class="bd form">
      <label class="fr"><span class="fl">名称</span><input type="text" class="fi" data-pf="name" value="${esc(p.name || '')}"></label>
      <div class="g3">
        <label>身份<select class="fi" data-pf="role">${Object.keys(ROLE).map(k => `<option value="${k}"${(p.role || 'system') === k ? ' selected' : ''}>${ROLE[k][0]}</option>`).join('')}</select></label>
        <div>触发器<button type="button" class="ddb" data-trig><span data-tv>${esc(trigText(yp.trig))}</span><i class="fa-solid fa-chevron-down"></i></button></div>
        <label>位置<select class="fi" data-pf="pos"><option value="relative"${inChat ? '' : ' selected'}>相对</option><option value="in_chat"${inChat ? ' selected' : ''}>聊天中 @深度</option></select></label></div>
      <div class="chips" data-tc hidden>${TRIG.map(([k, zh]) => `<button type="button" class="tg${yp.trig.includes(k) ? ' on' : ''}" data-tk="${k}">${zh}</button>`).join('')}</div>
      <div class="g3" data-dep${inChat ? '' : ' hidden'}>
        <label>深度<input type="number" class="fi" min="0" data-pf="depth" value="${+(p.position.depth || 0)}"></label>
        <label>顺序<input type="number" class="fi" data-pf="order" value="${+(p.position.order != null ? p.position.order : 100)}"></label><div></div></div>
      <div class="fld"><span class="lb">提示词<span class="sm"><span data-ptok>…</span> tokens</span></span>
        <textarea class="fi big" data-pf="content" spellcheck="false" placeholder="提示词">${esc(p.content || '')}</textarea></div>
      <div class="vsz" title="按住上下拖，改变输入框的高度"></div>
      <div class="note">触发器不选表示全部情况都发送。</div></div>`
    lyOpen(el, ypBack); ypTok()
  }
  // 提示词的 token 数：停手 0.3 秒后再算
  function ypTok() {
    clearTimeout(ypT)
    ypT = setTimeout(async () => {
      const st = yp, b = $('[data-ptok]', ypEl()); if (!st || !b) return
      const n = await tokens(st.p.content || '')
      if (yp === st) b.textContent = n == null ? '—' : String(n)
    }, 300)
  }
  function ypApply() {
    const p = yp.p
    p.injection_trigger = yp.trig.slice()
    const i = ys.d.prompts.findIndex(x => x.id === p.id)
    if (i >= 0) ys.d.prompts[i] = p; else ys.d.prompts.push(p)
    yDirty(); yePaint(); if (ys.st) yAPaint()
  }
  async function ypBack() {
    if (yp && yp.dirty) {
      const r = await askSave(`条目「${yp.p.name || ''}」有改动还没保存。保存后还要在编辑预设页点保存，才会写进预设。`)
      if (r === 'stay') return
      if (r === 'save' && ys) ypApply()
    }
    yp = null; lyClose(ypEl())
  }
  function ypClick(t) {
    if (!yp) return
    const el = ypEl()
    if (t.closest('[data-trig]')) { const c = $('[data-tc]', el); c.hidden = !c.hidden; return }
    const k = t.closest('[data-tk]')
    if (k) {
      const v = k.dataset.tk, i = yp.trig.indexOf(v)
      if (i < 0) yp.trig.push(v); else yp.trig.splice(i, 1)
      k.classList.toggle('on', i < 0); $('[data-tv]', el).textContent = trigText(yp.trig); yp.dirty = true
    }
  }
  function ypInput(e) {
    const t = e.target; if (!yp || !t.dataset.pf) return
    const f = t.dataset.pf, p = yp.p, el = ypEl()
    if (t.tagName === 'SELECT' && e.type !== 'change') return
    if (f === 'name' || f === 'content' || f === 'role') { p[f] = t.value; if (f === 'content') ypTok() }
    else if (f === 'pos') {
      const ic = t.value === 'in_chat'
      p.position = ic ? { type: 'in_chat', depth: +(p.position.depth || 4), order: +(p.position.order != null ? p.position.order : 100) } : { type: 'relative' }
      $('[data-dep]', el).hidden = !ic
      if (ic) { $('[data-pf="depth"]', el).value = p.position.depth; $('[data-pf="order"]', el).value = p.position.order }
    } else if (f === 'depth' || f === 'order') { if (p.position.type === 'in_chat') p.position[f] = Math.max(f === 'depth' ? 0 : -1e9, parseInt(t.value, 10) || 0) }
    yp.dirty = true
  }

  // ---------- 27.8 入口、装载和卸下（第 32 章调用） ----------
  const hasTHp = () => { const t = TH(); return !!(t && ['getPresetNames', 'getPreset', 'replacePreset', 'createPreset', 'deletePreset', 'renamePreset', 'loadPreset', 'getLoadedPresetName'].every(k => typeof t[k] === 'function')) }
  // 现在用的接口类型：先看酒馆「主 API」下拉框，读不到再看 getContext
  const mainApi = () => String(($('#main_api') || {}).value || (ctx() || {}).mainApi || '')
  // 切到聊天补全：已经是就不动；下拉框还没准备好时返回 false
  function useCC() {
    const s = $('#main_api'); if (!s || !s.options.length) return false
    if (s.value === 'openai') return true
    if (![...s.options].some(o => o.value === 'openai')) return false
    s.value = 'openai'; trig(s, 'change')
    toast('已切换到聊天补全', 'info')
    return true
  }
  // 下拉框还没准备好就每 0.5 秒试一次，最多 10 秒
  let ccT = 0
  function ccSoon() {
    let n = 0; clearInterval(ccT)
    ccT = setInterval(() => { if (useCC() || ++n > 20) clearInterval(ccT) }, 500)
    useCC()
  }
  // 侧边栏的「预设」：只支持聊天补全的预设；现在是文本补全时，先切过去，等酒馆换好预设列表再打开
  OPEN.preset = async () => {
    if (!hasTHp()) return toast('预设接口没有准备好，请刷新页面再试', 'warning', { timeOut: 8000 })
    if (mainApi() !== 'openai') { if (!useCC()) return toast('没能切到聊天补全，请在 API 面板里手动切换', 'warning'); await wait(400) }
    ylOpen()
  }
  function tyMount() {
    ccSoon()
    const c = ctx(), es0 = c && c.eventSource, et = (c && c.eventTypes) || {}
    if (!es0) return
    const hook = (k, f) => { if (!et[k]) return; es0.on(et[k], f); offs.push(() => { try { es0.removeListener(et[k], f) } catch (e) {} }) }
    hook('APP_READY', ccSoon)
    hook('SETTINGS_LOADED_AFTER', ccSoon)
    // 导入预设：所有分组默认折叠（和柏宝箱一样；酒馆在存下预设之前发出这个事件，改了会一起存进去）
    hook('OAI_PRESET_IMPORT_READY', d => { try { const g = getPath(d && d.data && d.data.extensions, GP); if (g && Array.isArray(g.groups)) g.groups.forEach(x => { if (x) x.collapsed = true }) } catch (e) {} })
    bbCheck()
  }
  function tyOff() {
    clearInterval(ylWT); clearInterval(ccT); clearTimeout(yTokT); clearTimeout(ypT)
    giveBack('tsy'); ys = null; yp = null
  }


  // ==================== 28. 世界书：列表、编辑世界书、编辑条目 ====================
  // ---------- 28.1 条目的字段：激活策略、位置、身份、次要关键词的逻辑 ----------
  const BK_STRAT = [['constant', '常量（一直发送）'], ['selective', '关键词'], ['vectorized', '向量化']]
  const BK_POS = [['before_character_definition', '角色定义之前'], ['after_character_definition', '角色定义之后'], ['before_example_messages', '示例消息之前'],
    ['after_example_messages', '示例消息之后'], ['before_author_note', '作者注释之前'], ['after_author_note', '作者注释之后'], ['at_depth', '@深度']]
  const BK_ROLES = [['system', '系统'], ['user', '用户'], ['assistant', 'AI 助手']]
  const BK_LOGIC = [['and_any', '含任一'], ['and_all', '含全部'], ['not_any', '不含任一'], ['not_all', '不含全部']]
  const bkOpts = (list, v) => list.map(([k, zh]) => `<option value="${k}"${k === v ? ' selected' : ''}>${zh}</option>`).join('')
    + (v == null || list.some(x => x[0] === v) ? '' : `<option value="${esc(v)}" selected>${esc(v)}</option>`)
  // 关键词可能是正则：先转成文字，免得复制时丢掉
  const bkStrs = a => (Array.isArray(a) ? a : []).map(k => String(k))
  const bkSplit = v => String(v || '').split(/[,，\n]/).map(x => x.trim()).filter(Boolean)
  // 把读到的条目补齐所有字段，后面改的时候不用一个个判断
  function bkNorm(x) {
    const e = Object.assign({}, x)
    const s = Object.assign({ type: 'selective', scan_depth: 'same_as_global' }, x.strategy || {})
    s.keys = bkStrs(s.keys)
    s.keys_secondary = Object.assign({ logic: 'and_any' }, s.keys_secondary || {}); s.keys_secondary.keys = bkStrs(s.keys_secondary.keys)
    e.strategy = s
    e.position = Object.assign({ type: 'after_character_definition', role: 'system', depth: 4, order: 100 }, x.position || {})
    e.recursion = Object.assign({ prevent_incoming: false, prevent_outgoing: false, delay_until: null }, x.recursion || {})
    e.effect = Object.assign({ sticky: null, cooldown: null, delay: null }, x.effect || {})
    if (e.probability == null) e.probability = 100
    return clone(e)
  }
  const bkBlank = id => ({ uid: id, name: '新条目', enabled: true, content: '', probability: 100,
    strategy: { type: 'selective', keys: [], keys_secondary: { logic: 'and_any', keys: [] }, scan_depth: 'same_as_global' },
    position: { type: 'after_character_definition', role: 'system', depth: 4, order: 100 },
    recursion: { prevent_incoming: false, prevent_outgoing: false, delay_until: null }, effect: { sticky: null, cooldown: null, delay: null } })
  const bkName = e => e.name || (e.strategy.keys || []).join('、') || ('条目 ' + e.uid)

  // ---------- 28.2 读取和操作（用酒馆助手的接口） ----------
  const hasTHb = () => { const t = TH(); return !!(t && ['getWorldbookNames', 'getGlobalWorldbookNames', 'rebindGlobalWorldbooks', 'getWorldbook', 'replaceWorldbook', 'createWorldbook', 'deleteWorldbook'].every(k => typeof t[k] === 'function')) }
  const wbGlob = () => { try { return (TH().getGlobalWorldbookNames() || []).slice() } catch (e) { return [] } }
  async function wbSetGlob(list) { await TH().rebindGlobalWorldbooks(list); later() }
  async function wbRefresh() { try { const c = ctx(); if (c && typeof c.updateWorldInfoList === 'function') await c.updateWorldInfoList() } catch (e) {} }
  function wbUnique(n) { const all = new Set(wbNames()); let x = n + ' 副本', i = 2; while (all.has(x)) x = `${n} 副本 ${i++}`; return x }
  // 原样读出酒馆存的世界书文件（导出、复制、重命名用，内容一个字段都不丢）
  async function wbRaw(n) { const r = await post('/api/worldinfo/get', { name: n }); return await r.json() }
  async function wbWrite(n, data) { await post('/api/worldinfo/edit', { name: n, data }); await wbRefresh() }
  // 改名或删除时，置顶、分组、显示顺序跟着改
  function wbMoveMeta(from, to) {
    const s = P4()
    for (const k of ['pin', 'groups', 'ord']) { if (s[k][from] != null) { if (to) s[k][to] = s[k][from]; delete s[k][from] } }
    save()
  }
  async function wbExport(n) {
    let data; try { data = await wbRaw(n) } catch (e) { return toast('没读到这本世界书', 'warning') }
    dl(n, data)
  }
  async function wbCopy(n) {
    const nn = wbUnique(n)
    await wbWrite(nn, await wbRaw(n))
    toast('已复制为「' + nn + '」', 'success')
    return nn
  }
  async function wbDel(list) {
    const r = await ask({ title: list.length > 1 ? `删除 ${list.length} 本世界书` : '删除世界书', info: '删除后无法恢复。关掉开关的会保留。', items: list.map(n => ({ n })), no: '保留' })
    if (!r || !r.pick.length) return false
    const fail = [], g = wbGlob()
    for (const n of r.pick) { try { await TH().deleteWorldbook(n); wbMoveMeta(n, null) } catch (e) { fail.push(n) } }
    const left = g.filter(n => !r.pick.includes(n) || fail.includes(n)); if (left.length !== g.length) { try { await wbSetGlob(left) } catch (e) {} }
    await wbRefresh()
    if (fail.length) toast('以下世界书没能删除：' + fail.join('、'), 'error', { timeOut: 8000 }); else toast('已删除', 'success')
    return true
  }
  // 重命名：酒馆没有改名的接口，先存一份新名字的，再删掉原来的；全局启用、角色、附加世界书、用户人设、当前聊天里的绑定都换成新名字
  async function wbRename(from, to) {
    await wbWrite(to, await wbRaw(from))
    const c = ctx(), done = []
    const g = wbGlob(); if (g.includes(from)) { await wbSetGlob(g.map(n => n === from ? to : n)); done.push('全局启用') }
    for (const ch of (c.characters || [])) {
      if (!ch || !ch.data || !ch.data.extensions || ch.data.extensions.world !== from) continue
      try { await post('/api/characters/merge-attributes', { avatar: ch.avatar, data: { extensions: { world: to } } }); ch.data.extensions.world = to; done.push('角色「' + ch.name + '」') } catch (e) {}
    }
    try {
      const m = await stMod('world-info.js')
      ;(m.world_info.charLore || []).forEach(x => { if (Array.isArray(x.extraBooks) && x.extraBooks.includes(from)) { x.extraBooks = x.extraBooks.map(n => n === from ? to : n); done.push('附加世界书') } })
    } catch (e) {}
    const pd = pu().persona_descriptions || {}
    for (const k in pd) if (pd[k] && pd[k].lorebook === from) { pd[k].lorebook = to; done.push('用户人设') }
    try { if (c.chatMetadata && c.chatMetadata.world_info === from) { c.chatMetadata.world_info = to; if (c.saveMetadata) await c.saveMetadata(); done.push('当前聊天') } } catch (e) {}
    save()
    await TH().deleteWorldbook(from)
    wbMoveMeta(from, to); await wbRefresh(); later()
    return done
  }
  async function wbNew() {
    const r = await ask({ title: '新建世界书', input: '', ph: '世界书名称', ok: '新建', pri: true })
    if (!r || !r.val) return
    if (wbNames().includes(r.val)) return toast('已经有同名的世界书了', 'warning')
    await TH().createWorldbook(r.val, [])
    await wbRefresh(); toast('已新建', 'success'); bkPaint(); beOpen(r.val)
  }
  // 导入：用酒馆自带的导入，导入完自动打开它的编辑页
  let bkWT = 0
  function wbImport() {
    const b = $('#world_import_button') || $('#world_import_file')
    if (!b) return toast('没找到酒馆的导入世界书按钮', 'warning')
    const before = new Set(wbNames()); b.click()
    let n = 0; clearInterval(bkWT)
    bkWT = setInterval(() => {
      if (++n > 60 || !lyOn(bkEl())) return clearInterval(bkWT)
      const nw = wbNames().find(x => !before.has(x))
      if (nw) { clearInterval(bkWT); bkPaint(); beOpen(nw) }
    }, 500)
  }

  // ---------- 28.3 列表页：搜索、排序、多选、加号 → 已启用的世界书 → 其他世界书；点一行就启用或关闭 ----------
  // 已启用的世界书：现在打开的角色绑定的（主世界书和附加世界书）排在最上面，名字后面标「角色」；没有全局启用也放在这一段
  let bkQ = '', bkMulti = false
  const bkSel = new Set()
  const bkEl = () => layer('tsb', '', el => {
    el.addEventListener('click', e => safe(bkClick)(e.target))
    el.addEventListener('input', e => { if (e.target.type === 'search') { bkQ = e.target.value; bkPaint() } })
  })
  // 现在打开的角色绑定的世界书；群聊或没打开角色时是空的
  function wbOfChar() {
    const out = new Set(), c = ctx(); if (!c || c.groupId || !hasChar(c)) return out
    try { const r = TH().getCharWorldbookNames('current'); if (r) { if (r.primary) out.add(r.primary); (r.additional || []).forEach(n => n && out.add(n)) } }
    catch (e) { const ch = (c.characters || [])[c.characterId], p = ch && priOf(ch); if (p) out.add(p) }
    return out
  }
  const hasChar = c => !!c && c.characterId !== undefined && c.characterId !== null && c.characterId !== ''
  function bkOpen() {
    bkQ = ''; bkMulti = false; bkSel.clear()
    const el = bkEl()
    el.innerHTML = hd('世界书') + `<div class="tb"></div>
      <div class="mn btns"><button type="button" data-pm="new"><i class="fa-solid fa-plus"></i>新建世界书</button><button type="button" data-pm="imp"><i class="fa-solid fa-file-import"></i>导入世界书</button></div>
      <div class="bd" data-lb></div>` + FD
    bkBar(); bkPaint()
    lyOpen(el, bkClose)
  }
  function bkClose() { clearInterval(bkWT); lyClose(bkEl()) }
  function bkBar() {
    const el = bkEl(); el.classList.toggle('multi', bkMulti)
    $('.tb', el).innerHTML = `<input type="search" class="fi" placeholder="搜索世界书" value="${esc(bkQ)}">
      <button type="button" class="ib" data-la="sort" title="切换排序"><span>${P4().sort === -1 ? 'Z-A' : 'A-Z'}</span></button>
      <button type="button" class="ib${bkMulti ? ' on' : ''}" data-la="multi" title="多选"><i class="fa-solid fa-list-check"></i></button>
      <button type="button" class="ib del bad" data-la="mdel" title="删除选中的"><i class="fa-solid fa-trash-can"></i></button>
      <button type="button" class="ib add" data-la="add" title="新建或导入世界书"><i class="fa-solid fa-plus"></i></button>`
  }
  // 以前最上面那一块已经并进列表；留着这个名字，别处调用时不出错
  function bkGl() {}
  // 两段：已启用的世界书（角色绑定的在最前）、其他世界书；每段里置顶的排在最前，其余按名字排序
  function bkPaint() {
    const el = D.getElementById('tsb'), l = el && $('[data-lb]', el); if (!l) return
    const q = bkQ.trim().toLowerCase(), g = new Set(wbGlob()), cb = wbOfChar(), pin = P4().pin, dir = P4().sort
    const arr = wbNames().filter(n => !q || n.toLowerCase().includes(q)).sort((a, b) => (!!pin[b] - !!pin[a]) || dir * a.localeCompare(b, 'zh'))
    if (!arr.length) { l.innerHTML = `<div class="empty">${q ? '没有符合的世界书' : '还没有世界书'}</div>`; return }
    const on = n => g.has(n) || cb.has(n)
    const row = n => `<div class="row${on(n) ? ' cur' : ''}" data-n="${esc(n)}">
        <div class="pick" data-pick="1" title="${cb.has(n) && !g.has(n) ? '绑定在现在的角色上，跟着角色一起启用' : g.has(n) ? '点击关闭全局启用' : '点击全局启用'}"><span class="ck${bkSel.has(n) ? ' on' : ''}"><i class="fa-solid fa-check"></i></span><span class="nm" title="${esc(n)}">${esc(n)}</span>${cb.has(n) ? '<span class="chip">角色</span>' : ''}</div>
        <div class="acts">
          <button type="button" class="ab" data-ra="exp" title="导出"><i class="fa-solid fa-file-export"></i></button>
          <button type="button" class="ab" data-ra="copy" title="复制"><i class="fa-solid fa-copy"></i></button>
          <button type="button" class="ab" data-ra="del" title="删除"><i class="fa-solid fa-trash-can"></i></button>
          <button type="button" class="ab${pin[n] ? ' on' : ''}" data-ra="pin" title="${pin[n] ? '取消置顶' : '置顶'}"><i class="fa-solid fa-thumbtack"></i></button>
          <button type="button" class="ab" data-ra="edit" title="编辑"><i class="fa-solid fa-pencil"></i></button></div></div>`
    const sec = (title, list, none) => `<b class="sub">${title}</b>` + (list.length ? '<div class="lst">' + list.map(row).join('') + '</div>' : `<div class="empty">${none}</div>`)
    const act = arr.filter(on).sort((a, b) => (cb.has(b) - cb.has(a)) || (!!pin[b] - !!pin[a]) || dir * a.localeCompare(b, 'zh'))
    l.innerHTML = sec('已启用的世界书', act, q ? '没有符合的' : '没有启用的世界书，点下面的世界书可以启用')
      + sec('其他世界书', arr.filter(n => !on(n)), q ? '没有符合的' : '所有世界书都启用了')
  }
  async function bkClick(t) {
    const el = bkEl(), a = t.closest('[data-la]')
    if (a) {
      const k = a.dataset.la
      if (k === 'sort') { const s = P4(); s.sort = -s.sort; save(); bkBar(); return bkPaint() }
      if (k === 'multi') { bkMulti = !bkMulti; bkSel.clear(); bkBar(); return bkPaint() }
      if (k === 'add') return void $('.mn', el).classList.toggle('on')
      if (k === 'mdel') {
        if (!bkSel.size) return toast('先勾选要删除的', 'info')
        if (await wbDel([...bkSel])) { bkMulti = false; bkSel.clear(); bkBar() }
        return bkPaint()
      }
      return
    }
    const m = t.closest('[data-pm]')
    if (m) { $('.mn', el).classList.remove('on'); return m.dataset.pm === 'new' ? wbNew() : wbImport() }
    const row = t.closest('.row[data-n]'); if (!row) return
    const n = row.dataset.n, ra = t.closest('[data-ra]')
    if (ra) {
      const k = ra.dataset.ra
      if (k === 'exp') return wbExport(n)
      if (k === 'copy') { await wbCopy(n); return bkPaint() }
      if (k === 'del') { if (await wbDel([n])) bkPaint(); return }
      if (k === 'pin') { const s = P4(); if (s.pin[n]) delete s.pin[n]; else s.pin[n] = 1; save(); return bkPaint() }
      if (k === 'edit') return beOpen(n)
      return
    }
    if (!t.closest('[data-pick]')) return
    if (bkMulti) { if (bkSel.has(n)) bkSel.delete(n); else bkSel.add(n); const ck = $('.ck', row); if (ck) ck.classList.toggle('on', bkSel.has(n)); return }
    // 点一行：启用或关闭全局启用，不弹提示；这一行移到另一段
    // 角色绑定、没有全局启用的：跟着角色启用，这里不改
    const g = wbGlob()
    if (!g.includes(n) && wbOfChar().has(n)) return toast('这本世界书绑定在现在的角色上，跟着角色一起启用。要解除绑定，请到编辑角色里改', 'info', { timeOut: 6000 })
    await wbSetGlob(g.includes(n) ? g.filter(x => x !== n) : g.concat(n))
    bkPaint()
  }

  // ---------- 28.4 编辑世界书：改动先记在草稿里，点保存或退出时确认保存，才写进世界书 ----------
  // bs = { name, d 草稿（条目数组）, dirty, q 条目搜索, gm 分组模式, gp 分组选的第一条 }
  let bs = null, beTokT = 0
  const beEl = () => layer('tsb-ed', '', el => {
    el.addEventListener('click', e => safe(beClick)(e.target))
    for (const t of ['input', 'change']) el.addEventListener(t, beInput)
    el.addEventListener('pointerdown', beDown)
  })
  async function beOpen(name) {
    let list
    try { list = await TH().getWorldbook(name) } catch (e) { return toast('读不出这本世界书：' + why(e), 'error') }
    bs = { name, d: (list || []).map(bkNorm), dirty: false, q: '', gm: false, gp: null }
    const el = beEl()
    el.className = 'tsw'
    el.innerHTML = hd('编辑世界书') + `<div class="top" data-top></div>
      <div class="tb"><input type="search" class="fi" data-eq placeholder="搜索世界书条目"><button type="button" class="ib" data-ea="grp" title="分组"><i class="fa-solid fa-layer-group"></i></button>
        <button type="button" class="ib add" data-ea="add" title="新建条目"><i class="fa-solid fa-plus"></i></button></div>
      <div class="bd" data-pl></div>` + FD
    beTop(); bePaint()
    lyOpen(el, beBack)
  }
  function beClose() { const el = beEl(); bs = null; lyClose(el, () => { if (!lyOn(el)) el.innerHTML = '' }); bkGl(); bkPaint() }
  async function beBack() {
    if (!bs) return beClose()
    if (bs.dirty) {
      const r = await askSave(`「${bs.name}」有改动还没保存。`)
      if (r === 'stay') return
      if (r === 'save' && !(await beSave())) return
    }
    beClose()
  }
  async function beSave() {
    if (!bs) return false
    try { await TH().replaceWorldbook(bs.name, clone(bs.d), { render: 'immediate' }); bs.dirty = false; beTop(); toast('已保存', 'success'); return true }
    catch (e) { toast('保存失败：' + why(e), 'error', { timeOut: 8000 }); return false }
  }
  const beDirty = () => { if (!bs) return; bs.dirty = true; beTop() }
  // 顶部：名字、token 数（开着的条目加起来）、条数、保存、复制、重命名、删除
  function beTop() {
    const el = bs && $('[data-top]', beEl()); if (!el) return
    el.innerHTML = `<div class="tx"><span class="nm" title="${esc(bs.name)}">${esc(bs.name)}</span>
        <span class="sm"><span data-tok>…</span> tokens · ${bs.d.length} 条${wbGlob().includes(bs.name) ? ' · 全局启用' : ''}${bs.dirty ? ' · 有改动没保存' : ''}</span></div>
      <button type="button" class="ib${bs.dirty ? ' on' : ''}" data-ea="save" title="保存"><i class="fa-solid fa-floppy-disk"></i></button>
      <button type="button" class="ib" data-ea="copy" title="复制"><i class="fa-solid fa-copy"></i></button>
      <button type="button" class="ib" data-ea="ren" title="重命名"><i class="fa-solid fa-i-cursor"></i></button>
      <button type="button" class="ib bad" data-ea="del" title="删除"><i class="fa-solid fa-trash-can"></i></button>`
    clearTimeout(beTokT)
    beTokT = setTimeout(async () => {
      const st = bs, b = $('[data-tok]', beEl()); if (!st || !b) return
      const n = await tokens(st.d.filter(x => x.enabled && x.content).map(x => x.content).join('\n'))
      if (bs === st) b.textContent = n == null ? '—' : String(n)
    }, 300)
  }
  // 复制和重命名用的是已经保存的文件：有改动时先问要不要保存
  async function beNeedSaved() {
    if (!bs.dirty) return true
    const r = await askSave('复制和重命名用的是已经保存的内容。要先保存现在的改动吗？')
    if (r === 'stay') return false
    return r === 'save' ? await beSave() : true
  }
  async function beRename() {
    if (!(await beNeedSaved())) return
    const r = await ask({ title: '重命名', info: '全局启用、角色、附加世界书、用户人设、当前聊天里的绑定会一起换成新名字。', input: bs.name, ph: '新名字', ok: '确定', pri: true })
    if (!r || !r.val || r.val === bs.name) return
    if (wbNames().includes(r.val)) return toast('已经有同名的世界书了', 'warning')
    try { const done = await wbRename(bs.name, r.val); bs.name = r.val; bs.dirty = false; beTop(); toast('已重命名' + (done.length ? '，更新了绑定：' + [...new Set(done)].join('、') : ''), 'success', { timeOut: 8000 }) }
    catch (e) { toast('重命名失败：' + why(e), 'error', { timeOut: 8000 }) }
  }
  async function beDelete() {
    const r = await ask({ title: '删除世界书', info: `要删除「${bs.name}」。删除后无法恢复。`, no: '保留' })
    if (!r) return
    try {
      const g = wbGlob(); if (g.includes(bs.name)) await wbSetGlob(g.filter(n => n !== bs.name))
      await TH().deleteWorldbook(bs.name); wbMoveMeta(bs.name, null); await wbRefresh()
    } catch (e) { return toast('删除失败：' + why(e), 'error') }
    bs.dirty = false; beClose(); toast('已删除', 'success')
  }

  // ---------- 28.5 条目列表：拖动、名字、移动、复制、删除、铅笔、开关；分组是可以折叠的一块（只在这个页面显示，不改世界书本身） ----------
  // 显示顺序：按住三道横线拖动后记在设置里，只影响这个页面的排列，不改条目的「顺序」数值
  function beView() {
    const ord = P4().ord[bs.name] || [], at = e => { const i = ord.indexOf(e.uid); return i < 0 ? 1e6 + bs.d.indexOf(e) : i }
    return bs.d.slice().sort((a, b) => at(a) - at(b))
  }
  const beGroups = () => { const g = P4().groups; return g[bs.name] || (g[bs.name] = []) }
  // 分组按起止两条记：换成在显示顺序里的位置，重叠的跳过
  function beResolved(v) {
    const idx = id => v.findIndex(e => e.uid === id), out = []
    for (const g of beGroups()) {
      let a = idx(g.from), b = idx(g.to); if (a < 0 || b < 0) continue
      if (a > b) [a, b] = [b, a]
      if (out.some(o => !(b < o.a || a > o.b))) continue
      out.push({ g, a, b })
    }
    return out.sort((x, y) => x.a - y.a)
  }
  function bePaint() {
    const el = beEl(), l = bs && $('[data-pl]', el); if (!l) return
    el.classList.toggle('gm', bs.gm); el.classList.toggle('srch', !!bs.q.trim())
    const gb = $('[data-ea="grp"]', el); if (gb) gb.classList.toggle('on', bs.gm)
    const q = bs.q.trim().toLowerCase(), v = beView(), gs = beResolved(v)
    const hit = e => !q || (bkName(e) + ' ' + e.strategy.keys.join(' ') + ' ' + (e.content || '')).toLowerCase().includes(q)
    const row = e => `<div class="pr${e.enabled ? '' : ' off'}" data-id="${e.uid}"${hit(e) ? '' : ' hidden'}>
      <span class="grip" data-grip title="按住拖动排序"><i class="fa-solid fa-grip-lines"></i></span>
      <span class="ck${bs.gp === e.uid ? ' on' : ''}"><i class="fa-solid fa-check"></i></span>
      <span class="nm" title="${esc(bkName(e))}">${esc(bkName(e))}</span>
      <button type="button" class="ab" data-ra="move" title="移动到别的世界书"><i class="fa-solid fa-arrow-right-arrow-left"></i></button>
      <button type="button" class="ab" data-ra="copy" title="复制"><i class="fa-solid fa-copy"></i></button>
      <button type="button" class="ab" data-ra="del" title="删除"><i class="fa-solid fa-trash-can"></i></button>
      <button type="button" class="ab" data-ra="edit" title="编辑"><i class="fa-solid fa-pencil"></i></button>
      ${SW('data-sw', e.enabled)}</div>`
    let h = bs.gm ? `<div class="empty">${bs.gp != null ? '再点一条，这两条和中间的条目会分成一组' : '点两条条目，这两条和中间的条目会分成一组'}</div>` : ''
    for (let i = 0; i < v.length;) {
      const g = gs.find(x => x.a === i)
      if (!g) { h += row(v[i]); i++; continue }
      const items = v.slice(g.a, g.b + 1)
      if (!q || items.some(hit)) h += `<div class="gb${g.g.open || q ? ' op' : ''}" data-gid="${esc(g.g.id)}">
        <div class="gh"><i class="fa-solid fa-chevron-right ch"></i><i class="fa-solid fa-folder"></i><span class="t" title="${esc(g.g.name)}">${esc(g.g.name)}</span><span class="c">${items.length}</span>
          <button type="button" class="ab" data-gx title="取消分组（不删条目）"><i class="fa-solid fa-object-ungroup"></i></button></div>
        <div class="gc">${items.map(row).join('')}</div></div>`
      i = g.b + 1
    }
    l.innerHTML = v.length ? h : '<div class="empty">这本世界书还没有条目，点加号新建</div>'
  }
  const beEnt = id => bs.d.find(e => String(e.uid) === String(id))
  const beNextUid = () => bs.d.reduce((m, e) => Math.max(m, +e.uid || 0), -1) + 1
  // 新条目放到显示顺序里某一条的后面
  function bePlaceAfter(afterUid, newUid) {
    const v = beView().map(e => e.uid).filter(x => x !== newUid), i = v.indexOf(afterUid)
    v.splice(i < 0 ? v.length : i + 1, 0, newUid)
    P4().ord[bs.name] = v; save()
  }
  async function beGrpPick(id) {
    id = beEnt(id).uid
    if (bs.gp == null) { bs.gp = id; return bePaint() }
    const v = beView(), a = v.findIndex(e => e.uid === bs.gp), b = v.findIndex(e => e.uid === id)
    const lo = Math.min(a, b), hi = Math.max(a, b)
    if (beResolved(v).some(o => !(hi < o.a || lo > o.b))) { bs.gp = null; bePaint(); return toast('和已有的分组重叠了，换两条试试', 'warning') }
    const r = await ask({ title: '新建分组', info: `把 ${hi - lo + 1} 条条目分成一组。分组只在这个页面显示，不影响世界书本身。`, input: '', ph: '分组名称', ok: '保存', pri: true })
    if (r && r.val) { beGroups().push({ id: uid(), name: r.val, from: v[lo].uid, to: v[hi].uid, open: true }); save(); toast('已分组', 'success') }
    bs.gm = false; bs.gp = null; bePaint()
  }
  async function beEntDel(id) {
    const e = beEnt(id); if (!e) return
    const r = await ask({ title: '删除条目', info: `要删除「${bkName(e)}」。点保存之前，退出时选「不保存」还能恢复。` })
    if (!r) return
    bs.d = bs.d.filter(x => x !== e); beDirty(); bePaint()
  }
  function beEntCopy(id) {
    const e = beEnt(id); if (!e) return
    const n = Object.assign(clone(e), { uid: beNextUid(), name: bkName(e) + ' 副本' })
    bs.d.push(n); bePlaceAfter(e.uid, n.uid); beDirty(); bePaint()
  }
  // 移动：马上生效。条目加进目标世界书，再从这本世界书（已经保存的版本）里删掉；草稿里其他没保存的改动不受影响
  async function beEntMove(id) {
    const e = beEnt(id); if (!e) return
    const r = await ask({ title: '移动条目', info: `把「${bkName(e)}」移动到哪本世界书？移动马上生效。`, choose: wbNames().filter(n => n !== bs.name) })
    if (!r || !r.val) return
    try {
      const tgt = (await TH().getWorldbook(r.val) || []).map(bkNorm)
      const n = Object.assign(clone(e), { uid: tgt.reduce((m, x) => Math.max(m, +x.uid || 0), -1) + 1 })
      await TH().replaceWorldbook(r.val, tgt.concat(n))
      const cur = (await TH().getWorldbook(bs.name) || []).map(bkNorm).filter(x => x.uid !== e.uid)
      await TH().replaceWorldbook(bs.name, cur, { render: 'immediate' })
    } catch (er) { return toast('移动失败：' + why(er), 'error', { timeOut: 8000 }) }
    bs.d = bs.d.filter(x => x !== e); beTop(); bePaint()
    toast('已移动到「' + r.val + '」', 'success')
  }
  async function beClick(t) {
    if (!bs) return
    const a = t.closest('[data-ea]')
    if (a) {
      const k = a.dataset.ea
      if (k === 'save') return beSave()
      if (k === 'copy') { if (await beNeedSaved()) { await wbCopy(bs.name); bkPaint() } return }
      if (k === 'ren') return beRename()
      if (k === 'del') return beDelete()
      if (k === 'grp') { bs.gm = !bs.gm; bs.gp = null; return bePaint() }
      if (k === 'add') return bpOpen(null)
      return
    }
    const gh = t.closest('.gh')
    if (gh) {
      const g = beGroups().find(x => x.id === gh.parentElement.dataset.gid); if (!g) return
      if (t.closest('[data-gx]')) { P4().groups[bs.name] = beGroups().filter(x => x !== g); save(); toast('已取消分组', 'success'); return bePaint() }
      g.open = !g.open; save(); return void gh.parentElement.classList.toggle('op', g.open)
    }
    const row = t.closest('.pr[data-id]'); if (!row || t.closest('.ts-sw, [data-grip]')) return
    const id = row.dataset.id
    if (bs.gm) return beGrpPick(id)
    const ra = t.closest('[data-ra]'); if (!ra) return
    const k = ra.dataset.ra
    if (k === 'move') return beEntMove(id)
    if (k === 'copy') return beEntCopy(id)
    if (k === 'del') return beEntDel(id)
    if (k === 'edit') return bpOpen(id)
  }
  function beInput(e) {
    const t = e.target; if (!bs) return
    if (t.matches('[data-eq]')) { bs.q = t.value; return bePaint() }
    if (t.matches('[data-sw]') && e.type === 'change') {
      const x = beEnt(t.closest('[data-id]').dataset.id); if (!x) return
      x.enabled = t.checked; t.closest('.pr').classList.toggle('off', !x.enabled); beDirty()
    }
  }
  // 拖动排序：按住三道横线上下拖；搜索和分组时不能拖
  function beDown(e) {
    const g = e.target.closest && e.target.closest('[data-grip]'); if (!g || !bs || bs.q.trim() || bs.gm) return
    const it = g.closest('[data-id]'); if (!it) return
    const el = beEl()
    dragBegin(e, it, {
      rows: () => $$('.pr[data-id]', el),
      done() { P4().ord[bs.name] = $$('.pr[data-id]', el).map(x => beEnt(x.dataset.id)).filter(Boolean).map(x => x.uid); save(); bePaint() },
    })
  }

  // ---------- 28.6 编辑条目：名称 → 激活策略、顺序、触发概率 → 位置、深度、身份 → 主要关键词 → 更多设置（默认收起）→ 内容 ----------
  // 保存只写进草稿，回到编辑世界书页再保存世界书；点 × 时有改动先问是否保存
  let bpS = null, bpT = 0
  const bpEl = () => layer('tsb-pe', '', el => {
    el.addEventListener('click', e => { const m = e.target.closest && e.target.closest('[data-more]'); if (m) m.parentElement.classList.toggle('op') })
    for (const t of ['input', 'change']) el.addEventListener(t, bpInput)
  })
  const bpNum = v => v === '' || v == null ? '' : v
  function bpOpen(id) {
    const src = id != null ? beEnt(id) : bkBlank(beNextUid()); if (!src) return
    const e = clone(src), s = e.strategy, p = e.position, k2 = s.keys_secondary, dep = p.type === 'at_depth'
    bpS = { isNew: id == null, e, dirty: id == null }
    const el = bpEl()
    el.innerHTML = hd(id != null ? '编辑世界书条目' : '新建世界书条目') + `<div class="bd form">
      <input type="text" class="fi" data-pf="name" value="${esc(e.name || '')}" placeholder="世界书条目名称">
      <div class="g3">
        <label>激活策略<select class="fi" data-pf="stype">${bkOpts(BK_STRAT, s.type)}</select></label>
        <label>顺序<input type="number" class="fi" data-pf="order" value="${+p.order || 0}"></label>
        <label>触发概率 %<input type="number" class="fi" min="0" max="100" data-pf="prob" value="${e.probability != null ? +e.probability : 100}"></label></div>
      <div class="g3">
        <label>位置<select class="fi" data-pf="ptype">${bkOpts(BK_POS, p.type)}</select></label>
        <label data-dep${dep ? '' : ' hidden'}>深度<input type="number" class="fi" min="0" data-pf="depth" value="${+p.depth || 0}"></label>
        <label data-dep${dep ? '' : ' hidden'}>身份<select class="fi" data-pf="role">${bkOpts(BK_ROLES, p.role || 'system')}</select></label></div>
      <div class="fld"><span class="lb">主要关键词</span><textarea class="fi auto" data-pf="keys" rows="1" placeholder="用逗号或换行分开">${esc(s.keys.join(', '))}</textarea></div>
      <div class="fold"><div class="fh" data-more><i class="fa-solid fa-sliders"></i>更多设置<i class="fa-solid fa-chevron-right ch"></i></div><div class="fb">
        <div class="fld"><span class="lb">次要关键词</span><textarea class="fi auto" data-pf="keys2" rows="1" placeholder="用逗号或换行分开">${esc(k2.keys.join(', '))}</textarea></div>
        <div class="g3">
          <label>次要关键词逻辑<select class="fi" data-pf="logic">${bkOpts(BK_LOGIC, k2.logic)}</select></label>
          <label>扫描深度<input type="number" class="fi" min="0" data-pf="sdepth" value="${typeof s.scan_depth === 'number' ? s.scan_depth : ''}" placeholder="跟全局"></label><div></div></div>
        <div class="g3">
          <label>粘性<input type="number" class="fi" min="0" data-pf="sticky" value="${bpNum(e.effect.sticky)}" placeholder="不设置"></label>
          <label>冷却<input type="number" class="fi" min="0" data-pf="cooldown" value="${bpNum(e.effect.cooldown)}" placeholder="不设置"></label>
          <label>延迟<input type="number" class="fi" min="0" data-pf="delay" value="${bpNum(e.effect.delay)}" placeholder="不设置"></label></div>
        <label class="fr"><span class="fl grow">不被其他条目激活</span>${SW('data-pf="pin"', e.recursion.prevent_incoming)}</label>
        <label class="fr"><span class="fl grow">不激活其他条目</span>${SW('data-pf="pout"', e.recursion.prevent_outgoing)}</label>
      </div></div>
      <div class="fld"><span class="lb">内容<span class="sm"><span data-ptok>…</span> tokens</span></span><textarea class="fi big" data-pf="content" spellcheck="false">${esc(e.content || '')}</textarea></div>
      <div class="vsz" title="按住上下拖，改变输入框的高度"></div></div>`
    lyOpen(el, bpBack)
    $$('textarea.auto', el).forEach(bpGrow)
    bpTok()
  }
  function bpGrow(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px' }
  function bpTok() {
    clearTimeout(bpT)
    bpT = setTimeout(async () => {
      const st = bpS, b = $('[data-ptok]', bpEl()); if (!st || !b) return
      const n = await tokens(st.e.content || '')
      if (bpS === st) b.textContent = n == null ? '—' : String(n)
    }, 300)
  }
  function bpApply() {
    const e = bpS.e, i = bs.d.findIndex(x => x.uid === e.uid)
    if (i >= 0) bs.d[i] = e; else bs.d.push(e)
    beDirty(); bePaint()
  }
  async function bpBack() {
    if (bpS && bpS.dirty) {
      const r = await askSave(`条目「${bkName(bpS.e)}」有改动还没保存。保存后还要在编辑世界书页点保存，才会写进世界书。`)
      if (r === 'stay') return
      if (r === 'save' && bs) bpApply()
    }
    bpS = null; lyClose(bpEl())
  }
  function bpInput(ev) {
    const t = ev.target; if (!bpS || !t.dataset.pf) return
    const f = t.dataset.pf, e = bpS.e
    if ((t.tagName === 'SELECT' || t.type === 'checkbox') && ev.type !== 'change') return
    const int = (v, min) => { const n = parseInt(v, 10); return isNaN(n) ? null : Math.max(min, n) }
    if (f === 'name') e.name = t.value
    else if (f === 'content') { e.content = t.value; bpTok() }
    else if (f === 'stype') e.strategy.type = t.value
    else if (f === 'order') e.position.order = int(t.value, -1e9) || 0
    else if (f === 'prob') { const n = int(t.value, 0); e.probability = Math.min(100, n == null ? 100 : n) }
    else if (f === 'ptype') { e.position.type = t.value; $$('[data-dep]', bpEl()).forEach(x => { x.hidden = t.value !== 'at_depth' }) }
    else if (f === 'depth') e.position.depth = int(t.value, 0) || 0
    else if (f === 'role') e.position.role = t.value
    else if (f === 'keys') { e.strategy.keys = bkSplit(t.value); bpGrow(t) }
    else if (f === 'keys2') { e.strategy.keys_secondary.keys = bkSplit(t.value); bpGrow(t) }
    else if (f === 'logic') e.strategy.keys_secondary.logic = t.value
    else if (f === 'sdepth') e.strategy.scan_depth = t.value === '' ? 'same_as_global' : int(t.value, 0)
    else if (f === 'sticky' || f === 'cooldown' || f === 'delay') e.effect[f] = t.value === '' ? null : int(t.value, 0)
    else if (f === 'pin') e.recursion.prevent_incoming = t.checked
    else if (f === 'pout') e.recursion.prevent_outgoing = t.checked
    bpS.dirty = true
  }
  OPEN.wi = () => { if (!hasTHb()) return toast('世界书接口没有准备好，请刷新页面再试', 'warning', { timeOut: 8000 }); bkOpen() }
  function bkOff() { clearInterval(bkWT); clearTimeout(beTokT); clearTimeout(bpT); bs = null; bpS = null }

  // ==================== 29. 聊天：长按菜单和多选 ====================
  // ---------- 29.1 多选时右上角的按钮显示 ×：盖在原来的图标上，不改按钮本身；首页出现前藏起酒馆原来的欢迎页 ----------
  const CSS_CHAT = `
html.tsm-multi body #ts-btn svg{display:none!important}
html.tsm-multi body #ts-btn::before{content:'';display:block;width:15px;height:15px;background:currentColor;
  -webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M6 6l12 12M18 6 6 18'/%3E%3C/svg%3E") center/contain no-repeat;
  mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M6 6l12 12M18 6 6 18'/%3E%3C/svg%3E") center/contain no-repeat}
/* 酒馆原来的欢迎页一出现就藏起来，不用等脚本，免得首页出现前闪一下（首页见 31.3） */
html.tsm-on #chat :is(.mes:has(.welcomePanel),.welcomePanel){display:none!important}
/* 首页第一次读聊天列表时显示「读取中」 */
#tsm-home .hld{grid-column:1/-1;display:flex;align-items:center;justify-content:center;gap:8px;padding:18px 4px;font-size:var(--ts-fn);color:var(--notes-text-tertiary)}
`

  // ---------- 29.2 菜单里的按钮 ----------
  // 第一排：插件的按钮、复制、改写、重写（只在最后一条 AI 消息上有）、分支、删除、隐藏、多选、更多
  // 「更多」展开的第二排：酒馆「…」里折叠的按钮（没开的功能不显示）、放进「更多」的插件按钮，最后是上移、下移
  const MENU_W = 52, MENU_COLS = 5   // 每个按钮多宽、一行最多几个
  const LP_MS = 480                  // 长按多久打开菜单（毫秒）
  // 酒馆自带的气泡按钮：不当作插件按钮
  const CORE = /(^|\s)(mes_translate|sd_message_gen|mes_narrate|mes_hide|mes_unhide|mes_embed|mes_create_bookmark|mes_create_branch|mes_copy|mes_prompt|extraMesButtonsHint|mes_edit|mes_delete)(\s|$)/
  const MORE = [['mes_translate', '翻译'], ['sd_message_gen', '配图'], ['mes_narrate', '朗读'], ['mes_embed', '附件'], ['mes_create_bookmark', '存档'], ['mes_prompt', '提示']]
  // 已知插件按钮的名字：按按钮的标题、文字和图标认；不认识的保留原名
  const PL_NAME = [[/收藏|favou?rite|fa-star/i, '收藏']]
  // 放进「更多」那一排的插件按钮和名字。要加别的，照着加一行：[/按钮上的英文/i, '两个字']
  const PL_MORE = [[/jump\s*to\s*swipe|swipe\s*history/i, '历史']]
  // 按在这些地方时不打开菜单：输入框、按钮、链接、思维链标题、左右切换回复的箭头
  const SKIP = 'textarea, input, select, button, a, summary, .mes_edit_buttons, .swipe_left, .swipe_right, .mes_buttons, .mes_reasoning_header'
  let menu = null, menuSt = null, lp = null, lastPT = '', noClick = 0
  // 按钮的图标：Font Awesome 图标一律用实心；没有时用里面的图片
  function btnIco(el) {
    const fa = el.matches('[class*="fa-"]') ? el : el.querySelector('[class*="fa-"]')
    if (fa) {
      const cls = [...fa.classList].filter(x => /^fa-/.test(x) && !/^fa-(regular|light|thin)$/.test(x))
      if (!cls.some(x => /^fa-(solid|brands)$/.test(x))) cls.unshift('fa-solid')
      return `<i class="${esc(cls.join(' '))}"></i>`
    }
    const im = el.querySelector('img, svg'); if (im) return `<span class="ico">${im.outerHTML}</span>`
    return '<i class="fa-solid fa-puzzle-piece"></i>'
  }
  const plKey = el => [el.title, el.getAttribute('aria-label'), tx(el), el.className, (el.querySelector('[class*="fa-"]') || {}).className].filter(Boolean).join(' ')
  const plMore = el => { const k = plKey(el), hit = PL_MORE.find(([re]) => re.test(k)); return hit ? hit[1] : '' }
  // 气泡按钮区和「…」里面直接放的插件按钮，看得见的才算
  function plAll(m) {
    const out = []
    for (const host of $$('.mes_buttons, .mes_buttons .extraMesButtons', m)) for (const el of host.children) {
      if (el.matches('.extraMesButtons') || CORE.test(el.className) || !shown(el)) continue
      out.push(el)
    }
    return out
  }
  const plugins = m => plAll(m).filter(el => !plMore(el))
  function plName(el) {
    const k = plKey(el)
    for (const [re, n] of PL_NAME) if (re.test(k)) return n
    return el.title || el.getAttribute('aria-label') || tx(el) || '插件'
  }
  function mores(m) {
    const out = []
    for (const [cls, n] of MORE) { const el = $('.mes_buttons .' + cls, m); if (el && shown(el)) out.push({ el, n }) }
    for (const el of plAll(m)) { const n = plMore(el); if (n) out.push({ el, n }) }
    return out
  }
  const isHid = m => m.getAttribute('is_system') === 'true'
  // 最后一条、不是用户发的、没被隐藏：才能重写
  const canRegen = (m, id) => { const chat = (ctx() || {}).chat || []; return id === chat.length - 1 && m.getAttribute('is_user') !== 'true' && !isHid(m) }
  function menuOpen(m, x, y) {
    menuClose()
    const id = +m.getAttribute('mesid'), ext = plugins(m), more = mores(m)
    const core = [['copy', '复制', 'fa-copy'], ['edit', '改写', 'fa-pen']]
      .concat(canRegen(m, id) ? [['regen', '重写', 'fa-rotate-right']] : [])
      .concat([['branch', '分支', 'fa-code-branch'], ['del', '删除', 'fa-trash-can'],
        isHid(m) ? ['unhide', '取消隐藏', 'fa-eye'] : ['hide', '隐藏', 'fa-eye-slash'], ['multi', '多选', 'fa-list-check'], ['more', '更多', 'fa-ellipsis']])
    const main = ext.map((el, i) => ({ k: 'p' + i, name: plName(el), ico: btnIco(el) }))
      .concat(core.map(([k, n, i]) => ({ k, name: n, ico: `<i class="fa-solid ${i}"></i>`, bad: k === 'del' })))
    const sub = more.map((o, i) => ({ k: 'x' + i, name: o.n, ico: btnIco(o.el) }))
      .concat([{ k: 'up', name: '上移', ico: '<i class="fa-solid fa-arrow-up"></i>' }, { k: 'down', name: '下移', ico: '<i class="fa-solid fa-arrow-down"></i>' }])
    const it = o => `<div class="it${o.bad ? ' bad' : ''}" data-mk="${o.k}" title="${esc(o.name)}">${o.ico}<span>${esc(o.name)}</span></div>`
    const cols = Math.min(MENU_COLS, main.length)
    menu.innerHTML = `<div class="g">${main.map(it).join('')}</div><div class="g mr">${sub.map(it).join('')}</div>`
    $$('.g', menu).forEach(g => { g.style.gridTemplateColumns = `repeat(${cols},${MENU_W}px)` })
    menuSt = { m, id, ext, more, x, y }
    menu.classList.add('on')
    menuPlace()
  }
  // 位置：在手指上方居中；上面放不下就放到手指下面；不超出屏幕
  function menuPlace() {
    const st = menuSt; if (!st) return
    const w = menu.offsetWidth, h = menu.offsetHeight, vw = W.innerWidth, vh = W.innerHeight
    let top = st.y - h - 14
    if (top < 50) top = Math.min(st.y + 18, vh - h - 8)
    menu.style.left = Math.min(Math.max(8, st.x - w / 2), vw - w - 8) + 'px'; menu.style.top = Math.max(8, top) + 'px'
  }
  function menuClose() { if (menu) menu.classList.remove('on', 'mo'); menuSt = null }

  // ---------- 29.3 每个按钮的作用 ----------
  const clickIn = (m, sel, zh) => { const b = $(sel, m); if (b) b.click(); else toast('这条消息没有「' + zh + '」', 'warning') }
  async function copyMes(m, id) {
    const c = ctx(), t = String(((c.chat || [])[id] || {}).mes || ($('.mes_text', m) || {}).innerText || '')
    try { await W.navigator.clipboard.writeText(t) } catch (e) {
      const ta = D.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;left:-9999px;opacity:0'
      D.body.appendChild(ta); ta.select(); try { D.execCommand('copy') } catch (e2) {} ta.remove()
    }
    toast('已复制', 'success')
  }
  // 重写：保留这条回复，再写一条新的，和往右滑出新回复一样；用左右箭头可以切回原来的那条
  function regen(m) {
    const s = $('.swipe_right', m) || $('#chat .last_mes .swipe_right')
    if (s) return void s.click()
    toast('这条消息没有往右滑的箭头，可能在酒馆的设置里关掉了滑动', 'warning')
  }
  // 上移、下移：和相邻的消息换位置，存好后重新载入聊天
  async function moveMes(id, d) {
    const c = ctx(), chat = c.chat || [], j = id + d
    if (j < 0 || j >= chat.length) return toast(d < 0 ? '已经是第一条了' : '已经是最后一条了', 'info')
    if (typeof c.saveChat !== 'function' || typeof c.reloadCurrentChat !== 'function') return toast('这个酒馆版本不支持移动消息', 'warning')
    const t = chat[id]; chat[id] = chat[j]; chat[j] = t
    await c.saveChat(); await c.reloadCurrentChat()
  }
  async function menuAct(k) {
    const st = menuSt; if (!st) return
    // 更多：展开或收起第二排，菜单不关
    if (k === 'more') { menu.classList.toggle('mo'); return menuPlace() }
    menuClose()
    const { m, id, ext, more } = st
    // 插件按钮和第二排的酒馆按钮：直接点气泡上原来的那个按钮
    if (k[0] === 'p') { const el = ext[+k.slice(1)]; if (el && el.isConnected) el.click(); return }
    if (k[0] === 'x') { const o = more[+k.slice(1)]; if (o && o.el.isConnected) o.el.click(); return }
    if (k === 'copy') return copyMes(m, id)
    if (k === 'edit') return clickIn(m, '.mes_edit', '改写')
    if (k === 'regen') return regen(m)
    if (k === 'branch') return clickIn(m, '.mes_create_branch', '分支')
    if (k === 'hide' || k === 'unhide') return slash(`/${k} ${id}`)
    if (k === 'del') { if (await ask({ title: '删除消息', info: `要删除第 ${id} 楼。删除后无法恢复。` })) await slash(`/cut ${id}`); return }
    if (k === 'multi') return mEnter(id)
    if (k === 'up' || k === 'down') return moveMes(id, k === 'up' ? -1 : 1)
  }

  // ---------- 29.4 长按和右键 ----------
  function lpCancel() { if (lp) { clearTimeout(lp.t); lp = null } }
  function lpDown(e) {
    lastPT = e.pointerType || ''
    if (multi || e.pointerType === 'mouse') return
    const m = e.target.closest && e.target.closest('#chat .mes[mesid]')
    if (!m || e.target.closest(SKIP) || $('.mes_text textarea', m)) return
    lpCancel()
    const x = e.clientX, y = e.clientY
    lp = { x, y, t: setTimeout(() => {
      lp = null; noClick = Date.now(); menuOpen(m, x, y)
      try { if (W.navigator.vibrate) W.navigator.vibrate(10) } catch (er) {}
    }, LP_MS) }
  }
  function lpMove(e) { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) lpCancel() }
  // 右键：电脑上打开菜单；手机长按时系统也会发出右键，这里只拦住系统菜单，菜单由长按打开
  function onCtx(e) {
    const m = e.target.closest && e.target.closest('#chat .mes[mesid]'); if (!m || multi) return
    if (e.target.closest('textarea, input, .mes_edit_buttons')) return
    e.preventDefault()
    if (lastPT === 'touch' || lastPT === 'pen') return
    menuOpen(m, e.clientX, e.clientY)
  }

  // ---------- 29.5 多选：点气泡勾选；输入框换成隐藏、取消隐藏、删除；点右上角的 × 退出 ----------
  let multi = false, mMo = null, bar = null
  const mSel = new Set()
  function ckPaint() {
    $$('#chat .mes[mesid]').forEach(m => {
      let c = $(':scope > .tsm-ck', m)
      if (!c) { c = D.createElement('input'); c.type = 'checkbox'; c.className = 'tsm-ck'; c.tabIndex = -1; m.appendChild(c) }
      c.checked = mSel.has(+m.getAttribute('mesid'))
    })
    barPaint()
  }
  function barPaint() {
    if (!bar) return
    const n = mSel.size ? ` (${mSel.size})` : ''
    bar.innerHTML = `<button type="button" data-ma="hide"><i class="fa-solid fa-eye-slash"></i>隐藏${n}</button>
      <button type="button" data-ma="unhide"><i class="fa-solid fa-eye"></i>取消隐藏${n}</button>
      <button type="button" class="bad" data-ma="del"><i class="fa-solid fa-trash-can"></i>删除${n}</button>`
  }
  function mEnter(id) {
    multi = true; mSel.clear(); if (id != null) mSel.add(id)
    padOpen(false); root.classList.add('tsm-multi'); ckPaint()
    // 新消息出现时也加上开关
    const chat = $('#chat'); if (chat) { mMo = new W.MutationObserver(() => W.requestAnimationFrame(ckPaint)); mMo.observe(chat, { childList: true }) }
  }
  function mExit() {
    if (!multi) return
    multi = false; mSel.clear()
    if (mMo) { mMo.disconnect(); mMo = null }
    root.classList.remove('tsm-multi'); $$('.tsm-ck').forEach(x => x.remove())
  }
  // 多选时点气泡：勾上或取消（等这次点击结束后再画，免得开关自己又弹回去）
  function mClick(e) {
    if (!multi) return
    const m = e.target.closest && e.target.closest('#chat .mes[mesid]'); if (!m) return
    e.preventDefault(); e.stopPropagation()
    const id = +m.getAttribute('mesid'); if (mSel.has(id)) mSel.delete(id); else mSel.add(id)
    setTimeout(ckPaint, 0)
  }
  // 从后往前处理，删除时前面的楼层号不会变
  async function mAct(k) {
    if (!mSel.size) return toast('先点气泡勾选消息', 'info')
    const ids = [...mSel].sort((a, b) => b - a)
    try {
      if (k === 'del') {
        if (!(await ask({ title: `删除 ${ids.length} 条消息`, info: '删除后无法恢复。' }))) return
        for (const id of ids) await slash(`/cut ${id}`)
      } else for (const id of ids) await slash(`/${k} ${id}`)
      toast(k === 'del' ? '已删除' : k === 'hide' ? '已隐藏' : '已取消隐藏', 'success')
    } catch (e) { toast('操作失败：' + why(e), 'error') }
    mExit()
  }

  // ==================== 30. 聊天：加号展开栏（魔法棒和左下角菜单的全部条目，每页 8 个） ====================
  // ---------- 30.1 读取条目 ----------
  const PER_PAGE = 8
  let plus = null, pad = null, padEdit = false, padList = [], padPg = 0, padN = 1
  function padItems() {
    const out = []
    const opt = $('#options .options-content') || $('#options')
    if (opt) for (const a of opt.children) {
      if (a.tagName === 'HR' || !shown(a)) continue
      const name = tx(a); if (!name) continue
      out.push({ key: 'o:' + (a.id || name), name, el: a, ico: btnIco(a) })
    }
    // 魔法棒菜单：一个分组里有好几个条目时，每个条目单独算
    const em = $('#extensionsMenu')
    if (em) for (const c of em.children) {
      if (c.tagName === 'HR' || !shown(c)) continue
      const leaves = $$('.list-group-item', c)
      for (const it of (leaves.length ? leaves : [c])) {
        if (!shown(it)) continue
        const name = tx(it); if (!name) continue
        out.push({ key: 'm:' + (it.id || c.id || '') + '|' + name, name, el: it, ico: btnIco(it) })
      }
    }
    const ord = P5().padOrd, at = x => { const i = ord.indexOf(x.key); return i < 0 ? 1e6 + out.indexOf(x) : i }
    return out.sort((a, b) => at(a) - at(b))
  }

  // ---------- 30.2 画出来：平时按页排；齿轮打开后所有条目排成一格一格，可以隐藏、恢复、拖动排序 ----------
  // 翻页方式：手机左右滑动，下面是圆点；电脑点下方中间的箭头。默认按设备选，点齿轮左边的按钮切换，之后记住
  // 齿轮打开时：右上角的 × 隐藏这一个，它会变灰、排到最后，右上角换成 +，点 + 恢复显示；按住图标拖动排序（手机上长按一下再拖）
  const touchDev = () => { try { return W.matchMedia('(pointer:coarse)').matches } catch (e) { return false } }
  const padPc = () => { const v = P5().padPc; return typeof v === 'boolean' ? v : !touchDev() }
  let padHold = null
  function padNav() {
    if (!pad) return
    $$('.dots i', pad).forEach((d, i) => d.classList.toggle('on', i === padPg))
    const b = $('.foot b', pad); if (b) b.textContent = `${padPg + 1}/${padN}`
    const p = $('.foot [data-pa="prev"]', pad), n = $('.foot [data-pa="next"]', pad)
    if (p) p.classList.toggle('off', padPg <= 0)
    if (n) n.classList.toggle('off', padPg >= padN - 1)
  }
  function padGo(i) {
    const pg = pad && $('.pages', pad); if (!pg) return
    padPg = Math.max(0, Math.min(padN - 1, i))
    pg.scrollTo({ left: padPg * pg.clientWidth, behavior: 'smooth' })
    padNav()
  }
  function padPaint() {
    if (!pad) return
    padList = padItems()
    const hide = P5().padHide, pc = padPc(), old = $('.ed', pad), top = old ? old.scrollTop : 0
    pad.classList.toggle('pc', pc)
    let h = `<div class="mode" data-pa="mode" title="${pc ? '电脑模式：点下面的箭头翻页。点这里换成手机模式' : '手机模式：左右滑动翻页。点这里换成电脑模式'}"><i class="fa-solid ${pc ? 'fa-desktop' : 'fa-mobile-screen'}"></i></div>
      <div class="gear${padEdit ? ' on' : ''}" data-pa="gear" title="隐藏和排序"><i class="fa-solid fa-gear"></i></div>`
    let foot = ''
    if (padEdit) {
      padN = 1
      h += '<div class="ed">' + (padList.map((x, i) => {
        const off = !!hide[x.key]
        return `<div class="it${off ? ' off' : ''}" data-i="${i}" title="${esc(x.name)}">${x.ico}<span>${esc(x.name)}</span>
          <b class="bx" data-bx="${off ? 'show' : 'hide'}" title="${off ? '显示' : '隐藏'}"><i class="fa-solid ${off ? 'fa-plus' : 'fa-xmark'}"></i></b></div>`
      }).join('') || '<div class="empty">没有条目</div>') + '</div>'
      foot = `<em>${touchDev() ? '长按图标拖动排序' : '按住图标拖动排序'}</em>`
    } else {
      const vis = padList.map((x, i) => [x, i]).filter(([x]) => !hide[x.key]), pages = []
      for (let i = 0; i < vis.length; i += PER_PAGE) pages.push(vis.slice(i, i + PER_PAGE))
      padN = Math.max(1, pages.length); padPg = Math.min(padPg, padN - 1)
      h += '<div class="pages">' + (pages.map(p => '<div class="pg">' + p.map(([x, i]) => `<div class="it" data-i="${i}" title="${esc(x.name)}">${x.ico}<span>${esc(x.name)}</span></div>`).join('') + '</div>').join('')
        || '<div class="empty">没有条目。点右上角的齿轮可以重新显示隐藏的条目</div>') + '</div>'
      if (padN > 1) foot = pc
        ? '<span data-pa="prev" title="上一页"><i class="fa-solid fa-chevron-left"></i></span><b></b><span data-pa="next" title="下一页"><i class="fa-solid fa-chevron-right"></i></span>'
        : `<div class="dots">${pages.map(() => '<i></i>').join('')}</div>`
    }
    // 最下面一条一直留着，高度不变
    pad.innerHTML = h + `<div class="foot">${foot}</div>`
    const ed = $('.ed', pad); if (ed) ed.scrollTop = top
    const pg = $('.pages', pad)
    if (pg) {
      pg.scrollLeft = padPg * pg.clientWidth
      pg.addEventListener('scroll', () => {
        if (padPc()) return
        const k = Math.round(pg.scrollLeft / Math.max(1, pg.clientWidth))
        if (k !== padPg) { padPg = k; padNav() }
      }, { passive: true })
    }
    padNav()
  }
  // 打开展开栏时，输入框上面的输入助手折叠起来（见 2.19）
  function padOpen(v) {
    if (!pad || !plus) return
    pad.classList.toggle('on', v); plus.classList.toggle('on', v)
    root.classList.toggle('tsm-padon', v)
    if (v) { padEdit = false; padPg = 0; padPaint() }
  }
  function padSaveOrd(keys) { P5().padOrd = keys; save() }
  function padClick(e) {
    e.stopPropagation()
    const t = e.target, a = t.closest('[data-pa]')
    if (a) {
      const k = a.dataset.pa
      if (k === 'gear') { padEdit = !padEdit; return padPaint() }
      if (k === 'mode') { const s = P5(); s.padPc = !padPc(); save(); padPg = 0; padPaint(); return toast(s.padPc ? '已换成电脑模式：点下方的箭头翻页' : '已换成手机模式：左右滑动翻页', 'info') }
      if (k === 'prev' || k === 'next') return padGo(padPg + (k === 'next' ? 1 : -1))
      return
    }
    // 隐藏：变灰，排到最后；恢复：排到最后一个显示的后面
    const bx = t.closest('[data-bx]')
    if (bx) {
      const x = padList[+bx.closest('[data-i]').dataset.i]; if (!x) return
      const s = P5(), keys = padList.map(y => y.key).filter(k => k !== x.key)
      if (bx.dataset.bx === 'hide') { s.padHide[x.key] = 1; keys.push(x.key) }
      else { delete s.padHide[x.key]; const i = keys.findIndex(k => s.padHide[k]); keys.splice(i < 0 ? keys.length : i, 0, x.key) }
      padSaveOrd(keys); return padPaint()
    }
    if (padEdit) return
    const it = t.closest('.it[data-i]'); if (!it) return
    const x = padList[+it.dataset.i]; padOpen(false)
    if (x && x.el.isConnected) x.el.click()
  }
  // 拖动排序：电脑按下就拖；手机长按 0.25 秒再拖，没到时间就移动手指，算是在上下滚动
  function padDown(e) {
    if (!padEdit) return
    const it = e.target.closest && e.target.closest('.ed .it'); if (!it || e.target.closest('[data-bx]')) return
    const go = () => {
      padHold = null
      try { if (W.navigator.vibrate) W.navigator.vibrate(10) } catch (er) {}
      dragBegin(e, it, { move: (y, x) => padSwap(it, x, y), done: padDropped })
    }
    if (e.pointerType === 'mouse') return go()
    padHoldStop()
    padHold = { x: e.clientX, y: e.clientY, t: setTimeout(go, 250) }
  }
  function padHoldStop(e) {
    if (!padHold) return
    if (e && e.type === 'pointermove' && Math.hypot(e.clientX - padHold.x, e.clientY - padHold.y) <= 8) return
    clearTimeout(padHold.t); padHold = null
  }
  // 拖到哪一格就插到它前面或后面；拖到上下边缘时自动滚动
  function padSwap(it, x, y) {
    const ed = $('.ed', pad); if (!ed) return
    const r = ed.getBoundingClientRect()
    if (y < r.top + 16) ed.scrollTop -= 6; else if (y > r.bottom - 16) ed.scrollTop += 6
    const o = D.elementFromPoint(x, y), tg = o && o.closest && o.closest('.ed .it')
    if (!tg || tg === it) return
    const tr = tg.getBoundingClientRect()
    tg.parentElement.insertBefore(it, x < tr.left + tr.width / 2 ? tg : tg.nextSibling)
  }
  function padDropped() { padSaveOrd($$('.ed .it', pad).map(x => padList[+x.dataset.i].key)); padPaint() }

  // ---------- 30.3 放进输入区：加号直接插在酒馆菜单按钮的位置（菜单按钮藏起来，见 2.19），不再计算偏移 ----------
  // 加号、展开栏、多选的按钮放进输入区；酒馆重画输入区后再放一次
  function ensureUi() {
    if (typingInSend()) return afterTyping(ensureUi)
    const lf = $('#leftSendForm'), sf = $('#send_form'); if (!lf || !sf) return
    if (plus) {
      const ob = $('#options_button')
      if (ob && ob.parentElement) { if (plus.nextElementSibling !== ob) ob.parentElement.insertBefore(plus, ob) }
      else if (plus.parentElement !== lf) lf.insertBefore(plus, lf.firstChild)
      plus.style.removeProperty('margin-left')
    }
    if (pad && pad.previousElementSibling !== sf) sf.after(pad)
    if (bar && bar.nextElementSibling !== sf) sf.before(bar)
  }

  // ==================== 31. 聊天：首页（最近聊天、搜索、历史聊天），以及聊天部分的装载和卸下 ====================
  // ---------- 31.1 读取聊天：只列出聊过天的；从首页删掉的不显示，之后有了新消息再出现 ----------
  // hmRows 是 null 时还没读过，首页显示「读取中」；读过以后再回到首页，先显示上次的列表，读完再更新
  let home = null, hmRows = null, hmT = 0, hmTok = 0, hmMo = null, hmQ = ''
  const RECENT_N = 3   // 最近聊天显示几个
  // 时间：今天显示时分，今年显示月日，更早显示年月日
  function fmtT(t) {
    if (!t) return ''
    const d = new Date(t), n = new Date(), p = x => String(x).padStart(2, '0')
    if (d.toDateString() === n.toDateString()) return p(d.getHours()) + ':' + p(d.getMinutes())
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日'
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate()
  }
  const plain = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
  // 从首页删掉的聊天：记下删掉的时间，聊天文件不动
  function hmHid() { const s = P5(); if (!s.hide || typeof s.hide !== 'object') s.hide = {}; return s.hide }
  async function hmLoad() {
    const my = ++hmTok, out = []
    try {
      const r = await post('/api/chats/recent', { max: 1000 })
      let j = await r.json(); if (!Array.isArray(j)) j = Object.values(j || {})
      for (const x of j) {
        if (!x || !x.file_name || !(x.avatar || x.group)) continue
        const g = x.group ? String(x.group) : ''
        out.push({ key: (g ? 'g:' + g : 'c:' + x.avatar) + '|' + x.file_name, who: g ? 'g:' + g : 'c:' + x.avatar, group: g, avatar: g ? '' : String(x.avatar),
          file: String(x.file_name), t: tsTime(x.last_mes), mes: plain(x.mes || x.last_message) })
      }
    } catch (e) { console.warn('[侧边栏] 读聊天列表失败', e) }
    if (my === hmTok) { hmRows = out; hmPaint() }
  }

  // ---------- 31.2 画出来：最近聊天是最近 3 个聊天对象的大图；下面的面板里是搜索框和全部聊天，置顶的排在最前，其余按时间排 ----------
  function hmInfo(r) {
    const c = ctx()
    if (r.group) { const g = (c.groups || []).find(x => String(x.id) === r.group); return { name: g ? g.name : '群聊', av: '', big: '' } }
    const ch = chOf(r.avatar), small = sqImg('char', r.avatar) || ('/thumbnail?type=avatar&file=' + encodeURIComponent(r.avatar))
    return { name: ch ? ch.name : r.avatar, av: small, big: bigChar(r.avatar) }
  }
  // 删掉之后没有新消息的不显示
  const hmVisible = r => { const h = hmHid()[r.key]; return !h || r.t > h }
  function hmPaint() {
    if (!home) return
    // 还没读过：两处都显示读取中
    if (hmRows === null) {
      const ld = '<div class="hld"><i class="fa-solid fa-spinner fa-spin"></i>读取中…</div>'
      home.classList.remove('nr')
      $('[data-hr]', home).innerHTML = ld; $('[data-hl]', home).innerHTML = ld
      return
    }
    const pin = P5().pin, rows = hmRows.filter(hmVisible).map(r => Object.assign({}, r, hmInfo(r)))
    // 最近聊天：每个聊天对象只取最近的那一条
    const seen = new Set(), rec = []
    for (const r of rows.slice().sort((a, b) => b.t - a.t)) {
      if (seen.has(r.who)) continue
      seen.add(r.who); rec.push(r)
      if (rec.length >= RECENT_N) break
    }
    // 历史聊天：按名字和最近一条内容搜索
    const q = hmQ.trim().toLowerCase()
    const his = rows.filter(r => !q || (r.name + ' ' + r.mes).toLowerCase().includes(q))
      .sort((a, b) => (!!pin[b.key] - !!pin[a.key]) || (b.t - a.t) || a.name.localeCompare(b.name, 'zh'))
    const icon = r => `<i class="fa-solid ${r.group ? 'fa-users' : 'fa-user'}"></i>`
    home.classList.toggle('nr', !rec.length)
    $('[data-hr]', home).innerHTML = rec.map(r => `<div class="rc" data-k="${esc(r.key)}" title="${esc(r.name)}">
        ${r.big ? `<img alt="" loading="lazy" src="${esc(bust(r.big))}" data-fb="${esc(r.av)}">` : icon(r)}<span class="rn">${esc(r.name)}</span></div>`).join('')
      || '<div class="empty">还没有聊天</div>'
    const grpOpen = window.__glassGrpOpen || (window.__glassGrpOpen = {})
    const byWho = new Map()
    for (const r of his) { const k = r.who || r.name; if (!byWho.has(k)) byWho.set(k, []); byWho.get(k).push(r) }
    const rowHtml = r => `<div class="hr" data-k="${esc(r.key)}">
        <span class="hav">${r.av ? `<img alt="" loading="lazy" src="${esc(r.av)}">` : icon(r)}</span>
        <div class="htx"><span class="hn" title="${esc(r.name)}">${esc(r.name)}</span><span class="l2" title="${esc(r.mes)}">${esc(r.mes || '没有消息')}</span></div>
        <div class="hs"><span class="tm">${esc(fmtT(r.t))}</span><span class="hbs">
          <span class="hb${pin[r.key] ? ' on' : ''}" data-ha="pin" title="${pin[r.key] ? '取消置顶' : '置顶'}"><i class="fa-solid fa-thumbtack"></i></span>
          <span class="hb" data-ha="del" title="从列表中删除（聊天记录不删）"><i class="fa-solid fa-trash-can"></i></span></span></div></div>`
    $('[data-hl]', home).innerHTML = [...byWho.entries()].map(([k, list]) => {
      if (list.length < 2 || q) return list.map(rowHtml).join('')
      const r0 = list[0], open = !!grpOpen[k]
      const head = `<div class="hr grp" data-grp="${esc(k)}">
        <span class="hav">${r0.av ? `<img alt="" loading="lazy" src="${esc(r0.av)}">` : icon(r0)}</span>
        <div class="htx"><span class="hn">${esc(r0.name)}</span><span class="l2">${list.length} 条聊天 · 最近 ${esc(fmtT(r0.t))}</span></div>
        <div class="hs"><span class="tm">${open ? '收起' : '展开'}</span></div></div>`
      return head + (open ? `<div class="grp-body">${list.map(rowHtml).join('')}</div>` : '')
    }).join('') || `<div class="empty">${q ? '没有符合的聊天' : '还没有聊天'}</div>`
  }

  // ---------- 31.3 打开、置顶、从列表中删除；什么时候显示首页 ----------
  async function hmOpen(r) {
    if (r.group) return ctx().openGroupChat(r.group, r.file.replace(/\.jsonl$/, ''))
    return openChat(r.avatar, r.file)
  }
  // 删除：只从首页列表里移走，聊天文件不动；之后这个聊天有了新消息，会重新出现在列表里
  function hmHide(r) {
    hmHid()[r.key] = Date.now()
    delete P5().pin[r.key]; save()
    toast('已从列表中删除，记录还在', 'info')
    hmPaint()
  }
  function hmClick(e) {
    const grp = e.target.closest && e.target.closest('[data-grp]')
    if (grp) { const o = window.__glassGrpOpen || (window.__glassGrpOpen = {}); o[grp.dataset.grp] = !o[grp.dataset.grp]; return hmPaint() }
    const row = e.target.closest && e.target.closest('[data-k]'); if (!row) return
    const r = (hmRows || []).find(x => x.key === row.dataset.k); if (!r) return
    const a = e.target.closest('[data-ha]')
    if (a && a.dataset.ha === 'pin') { const s = P5(); if (s.pin[r.key]) delete s.pin[r.key]; else s.pin[r.key] = 1; save(); return hmPaint() }
    if (a && a.dataset.ha === 'del') return hmHide(r)
    hmOpen(r).catch(er => toast('打开失败：' + why(er), 'error'))
  }
  // 聊天区里出现欢迎页时显示首页，打开聊天后去掉。首页放在页面最外层，铺满整个屏幕
  // 酒馆原来的欢迎页由 CSS 直接藏起来（见 29.1），这里一发现欢迎页就马上把首页放上去，先画一次（读取中或上次的列表），再读最新的
  // 历史聊天列表包在 .hlw 里，上下各压一条渐变毛玻璃（.hft、.hfb，见 2.19）
  function hmEnsure() {
    hmT = 0
    if (typingInSend()) return afterTyping(hmEnsure)
    const chat = $('#chat'); if (!chat) return
    const wp = $('.welcomePanel', chat)
    if (!wp) { if (home && home.isConnected) home.remove(); root.classList.remove('tsm-home'); return }
    ;(wp.closest('.mes') || wp).classList.add('tsm-hide')
    if (!home) {
      home = D.createElement('div'); home.id = 'tsm-home'; hmQ = ''
      home.innerHTML = `<div class="hh"><b>信息</b></div><b class="hc">最近聊天</b><div class="rcs" data-hr></div>
        <div class="hp"><input type="search" class="hq" placeholder="搜索名字或聊天内容">
          <div class="hlw"><div class="hl" data-hl></div><div class="hft"></div><div class="hfb"></div></div></div>`
      home.addEventListener('click', hmClick)
      home.addEventListener('input', e => { if (e.target.matches('.hq')) { hmQ = e.target.value; hmPaint() } })
      home.addEventListener('keydown', e => e.stopPropagation())
      // 大图读不出来时换成缩略图
      home.addEventListener('error', e => { const i = e.target; if (i && i.tagName === 'IMG' && i.dataset.fb) { const f = i.dataset.fb; delete i.dataset.fb; i.src = f } }, true)
    }
    if (!home.isConnected) D.body.appendChild(home)
    if (!root.classList.contains('tsm-home')) { root.classList.add('tsm-home'); padOpen(false); menuClose(); mExit(); hmPaint(); hmLoad() }
  }
  // 不再等 0.1 秒：聊天区一变就在下一刻检查
  const hmSoon = () => { if (!hmT) hmT = setTimeout(hmEnsure, 0) }

  // ---------- 31.4 聊天部分的装载和卸下（第 32 章调用）；监听都记在 fOffs 里，卸下时一起去掉 ----------
  function chMount() {
    const chat = $('#chat'); if (!chat || !$('#send_form')) return
    menu = D.createElement('div'); menu.id = 'tsm-menu'
    menu.addEventListener('click', e => { e.stopPropagation(); const it = e.target.closest('[data-mk]'); if (it) safe(menuAct)(it.dataset.mk) })
    plus = D.createElement('div'); plus.id = 'tsm-plus'; plus.title = '更多'; plus.innerHTML = '<i class="fa-solid fa-plus"></i>'
    plus.addEventListener('click', e => { e.stopPropagation(); padOpen(!isOn(pad)) })
    pad = D.createElement('div'); pad.id = 'tsm-pad'
    pad.addEventListener('click', padClick)
    pad.addEventListener('pointerdown', padDown)
    // 手机长按拖动：手指移动、松开时取消还没开始的长按；拖动时不让页面跟着滚
    for (const t of ['pointermove', 'pointerup', 'pointercancel']) pad.addEventListener(t, padHoldStop)
    pad.addEventListener('touchmove', e => { if (drag && pad.contains(drag.it)) e.preventDefault() }, { passive: false })
    bar = D.createElement('div'); bar.id = 'tsm-bar'
    bar.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('[data-ma]'); if (b) mAct(b.dataset.ma) })
    D.body.appendChild(menu)
    ensureUi(); barPaint()
    root.classList.add('tsm-on')
    // 长按、右键、多选时点气泡
    fOn(D, 'pointerdown', lpDown, true)
    fOn(D, 'pointermove', lpMove, true)
    fOn(D, 'pointerup', lpCancel, true)
    fOn(D, 'pointercancel', lpCancel, true)
    fOn(D, 'contextmenu', onCtx, true)
    fOn(D, 'click', e => {
      // 长按松手后的那一下点击不算，免得点到气泡里的东西
      if (Date.now() - noClick < 600 && e.target.closest && e.target.closest('#chat')) { e.stopPropagation(); e.preventDefault(); return }
      mClick(e)
      if (e.target.closest && e.target.closest('#send_but')) padOpen(false)
    }, true)
    // 点菜单外面、滑动聊天区时收起菜单
    fOn(D, 'pointerdown', e => { if (isOn(menu) && !(e.target.closest && e.target.closest('#tsm-menu'))) menuClose() }, true)
    fOn(D, 'scroll', e => { if (isOn(menu) && e.target && e.target.id === 'chat') menuClose() }, true)
    fOn(D, 'keydown', e => { if (e.key === 'Escape') { if (isOn(menu)) menuClose(); else if (multi) mExit() } }, true)
    // 多选时：右上角的按钮只负责退出多选
    fOn(W, 'click', e => { if (multi && e.target.closest && e.target.closest('#ts-btn')) { e.stopImmediatePropagation(); e.preventDefault(); mExit() } }, true)
    // 首页：聊天区内容变了就重新检查
    hmMo = new W.MutationObserver(hmSoon); hmMo.observe(chat, { childList: true, subtree: true })
    const c = ctx(), es0 = c.eventSource, et = c.eventTypes || {}
    if (es0) for (const k of ['CHAT_CHANGED', 'APP_READY', 'CHARACTER_DELETED']) {
      if (!et[k]) continue
      const f = () => { mExit(); menuClose(); padOpen(false); ensureUi(); hmSoon() }
      es0.on(et[k], f); fOffs.push(() => { try { es0.removeListener(et[k], f) } catch (e) {} })
    }
    hmSoon()
  }
  function chOff() {
    clearTimeout(hmT); lpCancel(); padHoldStop()
    mExit(); menuClose()
    if (hmMo) { hmMo.disconnect(); hmMo = null }
    for (const el of [menu, plus, pad, bar, home]) if (el) el.remove()
    $$('.tsm-hide').forEach(x => x.classList.remove('tsm-hide'))
    menu = plus = pad = bar = home = null
    root.classList.remove('tsm-on', 'tsm-multi', 'tsm-home', 'tsm-padon')
  }

  // ==================== 32. 装载、卸下、启动 ====================
  // ---------- 32.1 装载：侧边栏、右上角按钮、回顶回底，以及各章的监听 ----------
  let rootMo = null
  function setup() {
    const holder = $('#top-settings-holder')
    if (!holder || $('#ts-style')) return
    const st = D.createElement('style'); st.id = 'ts-style'; st.textContent = CSS + CSS_CHAT; D.head.appendChild(st)
    btn = D.createElement('button'); btn.id = 'ts-btn'; btn.type = 'button'
    scrim = D.createElement('div'); scrim.id = 'ts-scrim'
    edgeT = D.createElement('div'); edgeT.id = 'ts-edge-t'; edgeT.setAttribute('aria-hidden', 'true')
    side = D.createElement('div'); side.id = 'ts-side'; side.setAttribute('role', 'navigation'); side.setAttribute('aria-label', '侧边栏')
    nav = D.createElement('div'); nav.id = 'ts-nav'
    nav.innerHTML = `<button type="button" class="ts-nb" id="ts-up" data-nav="up" title="回到顶部">${UP_SVG}</button><button type="button" class="ts-nb" id="ts-down" data-nav="dn" title="回到底部">${DN_SVG}</button>`
    navU = $('#ts-up', nav); navD = $('#ts-down', nav)
    // 顶部边缘的毛玻璃放进聊天区（底部雾化带已删，见 ts-edge-b 隐藏兜底）
    ;($('#sheld') || D.body).append(edgeT)
    D.body.append(nav, scrim, side, btn)
    frameMount()
    root.classList.add('ts-on')
    applyNight(); applyPal(); applyMes(); applyPop(); applyFlags(); fxShade()
    build(); syncBtn()
    applyCgrid(); wiSnapAll(); fxBake()
    btn.addEventListener('pointerdown', onBtnDown)
    btn.addEventListener('click', onBtnClick)
    scrim.addEventListener('click', () => openSide(false))
    side.addEventListener('click', onClick)
    side.addEventListener('input', onInput)
    side.addEventListener('change', onInput)
    nav.addEventListener('click', onNav)
    // 顶栏有插件加按钮时重新生成侧边栏
    mo = new W.MutationObserver(() => { clearTimeout(bt); bt = setTimeout(build, 200) })
    mo.observe(holder, { childList: true })
    // 酒馆面板一关上就播推回动画
    mo2 = new W.MutationObserver(onPanelClass)
    mo2.observe(holder, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true })
    // 侧边栏收起时，特效动画也跟着停
    rootMo = new W.MutationObserver(fxSync)
    rootMo.observe(root, { attributes: true, attributeFilter: ['class'] })
    bindNav(); sqStart()
    tkMount(); tyMount(); chMount(); lkMount()
    ldSoon()
  }

  // ---------- 32.2 卸下：搬进页面的酒馆内容原样搬回去，加上的类名和变量都去掉（自定义 CSS 里的加载页保留，要去掉请关「美化加载页」） ----------
  function teardown() {
    for (const o of [mo, mo2, rootMo]) if (o) o.disconnect()
    mo = mo2 = rootMo = null
    clearTimeout(bt); clearTimeout(ut); clearTimeout(spinT); clearTimeout(morphT); clearTimeout(ldT)
    if (palRaf) { W.cancelAnimationFrame(palRaf); palRaf = 0 }
    chOff(); tyOff(); tkOff(); bkOff(); pgOff(); fxOff(); wiOff(); cgOff(); unbindNav()
    frameOff()
    edState = null; palPreview = null
    root.classList.remove('ts-cgrid'); cgridRun()
    for (const id of ['ts-style', 'ts-pal', 'ts-side', 'ts-btn', 'ts-scrim', 'ts-nav', 'ts-edge-t', 'ts-edge-b']) { const el = D.getElementById(id); if (el) el.remove() }
    side = btn = scrim = nav = edgeT = navU = navD = null
    $$('#top-settings-holder > .ts-hide').forEach(el => el.classList.remove('ts-hide'))
    $$('#top-settings-holder .ts-closing').forEach(el => el.classList.remove('ts-closing'))
    root.classList.remove('ts-on', 'ts-open', 'ts-sclose', 'ts-snt', 'ts-ly', 'ts-night', 'ts-day', 'ts-cardbg', 'ts-nobtn', 'ts-nonav', 'ts-navoff', 'ts-morph', 'tsx-img')
    for (const p of ['--ts-mes-a', '--ts-mes-blur', '--ts-mes-fs', '--ts-mes-mx', '--ts-pop-a', '--ts-pop-blur', '--ts-pop-fs', '--ts-pop-mx', '--ts-cardbg', '--ts-cbz', '--ts-cbp', '--ts-cbf', '--ts-in-h', '--ts-vh', '--tsx-shd', '--tsx-shn']) root.style.removeProperty(p)
  }

  // ---------- 32.3 左下角菜单里的「侧边栏开关」：只管这次会话，刷新后恢复 ----------
  function addMenuItem() {
    const box = $('#options .options-content') || $('#options'); if (!box) return
    let a = $('#ts-menu-item')
    if (!a) {
      a = D.createElement('a'); a.id = 'ts-menu-item'; a.className = 'interactable'; a.tabIndex = 0
      box.appendChild(a)
      a.addEventListener('click', () => { live ? turnOff() : turnOn() })
    }
    a.innerHTML = `<i class="fa-lg fa-solid fa-table-columns"></i><span>侧边栏开关${live ? '' : '（已关）'}</span>`
  }
  function turnOff() { live = false; teardown(); addMenuItem(); toast('侧边栏已关，在左下角菜单里再点一次可以打开') }
  function turnOn() { live = true; setup(); addMenuItem() }

  // ---------- 32.4 监听酒馆的事件 ----------
  function mount() {
    const c = ctx()
    if (!c || !D.body || !$('#top-settings-holder') || !$('#chat') || !$('#send_form')) return false
    setup(); addMenuItem(); psModSync().then(later)
    on(D, 'change', e => {
      const t = e.target; if (!live || !t || !t.closest) return
      // 换美化会替换自定义 CSS，之后重新写入加载页
      if (t.closest('#themes, #world_info, #connection_profiles, select[id^="settings_preset"], #model_custom_select, #custom_model_id, select[id^="model_"], #chat_completion_source, #main_api')) { later(); ldSoon() }
      // 上传新头像后重新加载
      if (t.type === 'file' && /avatar/i.test(t.id || '')) { avBust = Date.now(); setTimeout(() => { avBust = Date.now(); later() }, 1500) }
    }, true)
    on(D, 'input', e => { if (live && e.target.id === 'custom_model_id') later() }, true)
    on(D, 'click', e => {
      const t = e.target; if (!live || !t.closest) return
      if (t.closest('#options_button, #options, #tsm-plus')) setTimeout(addMenuItem, 60)
      if (t.closest('#user_avatar_block, #persona-management-block')) { avBust = Date.now(); psCurAv = ''; setTimeout(() => { psModSync().then(later) }, 500) }
      if (t.closest('#connection_profiles')) setTimeout(later, 400)
      // 点酒馆角色编辑页的删除按钮时，先记下这张卡的世界书
      if (t.closest('#delete_button')) wiSnapCur()
      // 换聊天背景后更新加载页
      if (t.closest('#Backgrounds, #bg_menu_content')) ldSoon()
    }, true)
    on(D, 'visibilitychange', fxSync)
    const onEv = () => { if (!live) return; later(); wiSnapSoon(); layoutLater(); ldSoon() }
    const es0 = c.eventSource, et = c.eventTypes || {}
    if (es0) {
      for (const k of ['APP_READY', 'SETTINGS_LOADED_AFTER', 'SETTINGS_UPDATED', 'CHAT_CHANGED', 'CHARACTER_EDITED', 'CHARACTER_PAGE_LOADED', 'ONLINE_STATUS_CHANGED', 'PRESET_CHANGED', 'OAI_PRESET_CHANGED_AFTER', 'WORLDINFO_SETTINGS_UPDATED', 'CONNECTION_PROFILE_LOADED', 'GROUP_UPDATED', 'MAIN_API_CHANGED', 'CHATCOMPLETION_MODEL_CHANGED', 'CHATCOMPLETION_SOURCE_CHANGED', 'PERSONA_CHANGED', 'MESSAGE_RECEIVED', 'MESSAGE_SENT']) {
        if (!et[k]) continue
        es0.on(et[k], onEv); offs.push(() => { try { es0.removeListener(et[k], onEv) } catch (e) {} })
      }
      // 人设被酒馆自己换掉时（绑定角色/聊天自动切换等），同步当前人设的头像文件，别再认成同名的第一个
      if (et.PERSONA_CHANGED) {
        const onPersona = () => { if (live) psModSync().then(later) }
        es0.on(et.PERSONA_CHANGED, onPersona); offs.push(() => { try { es0.removeListener(et.PERSONA_CHANGED, onPersona) } catch (e) {} })
      }
      // 在酒馆自带的列表里删了角色：弹出世界书删除确认（第 11 章）
      if (et.CHARACTER_DELETED) {
        const onDel = d => { if (live) wiOnDelete(d) }
        es0.on(et.CHARACTER_DELETED, onDel); offs.push(() => { try { es0.removeListener(et.CHARACTER_DELETED, onDel) } catch (e) {} })
      }
    }
    setTimeout(autoOpen, 600)
    return true
  }

  // ---------- 32.5 关闭脚本时清理 ----------
  function destroy() {
    offs.splice(0).forEach(f => { try { f() } catch (e) {} })
    if ($('#ts-style')) teardown()
    const a = $('#ts-menu-item'); if (a) a.remove()
    if (W.__ts && W.__ts.destroy === destroy) delete W.__ts
  }
  W.__ts = { destroy }
  window.addEventListener('pagehide', () => { try { destroy() } catch (e) {} })

  // ---------- 32.6 启动：等酒馆加载完再装；30 秒还没准备好就提示。装好后弹一次操作提示，3 秒后检查一次，有问题时提示刷新 ----------
  // 页面打开一段时间后才启动的（比如刚在酒馆助手里打开这个脚本），提示里多一个「刷新页面」按钮
  let tries = 0
  const lateStart = !!(W.performance && W.performance.now() > 30000)
  ;(function boot() {
    try {
      if (mount()) { setTimeout(health, 3000); setTimeout(tip, 800); return }
      if (++tries < 60) return void setTimeout(boot, 500)
      toast(ctx() ? '侧边栏没能启动：没找到酒馆的页面，请刷新再试' : '侧边栏没连上酒馆，请刷新页面再试', 'warning', { timeOut: 0 })
    } catch (e) {
      console.error('[侧边栏]', e)
      if (W.toastr) W.toastr.error(String(e && e.stack || e).slice(0, 300), '侧边栏脚本出错', { timeOut: 0, extendedTimeOut: 0 })
      try { teardown() } catch (e2) {}
    }
  })()
  function tip() {
    if (!live) return
    const how = touchDev() ? '长按' : '右键'
    const info = `编辑聊天内容请${how}聊天气泡，会弹出复制、改写、删除、多选等按钮。`
      + (lateStart ? '侧边栏是在页面打开后才启动的。如果右上角没有 ×，或者有按钮点了没反应，刷新一次页面就好。' : '')
    ask(lateStart ? { title: '侧边栏已打开', info, ok: '刷新页面', no: '知道了', pri: true } : { title: '侧边栏已打开', info, ok: '知道了', no: null, pri: true })
      .then(r => { if (lateStart && r) W.location.reload() })
  }
  // 旧的脚本 1～5 还开着时，会和整合版抢同一批页面和右上角的按钮；按钮没画出来时也提示刷新
  function health() {
    if (!live) return
    const old = ['__tsSide', '__tsP2', '__tsP3', '__tsP4', '__tsP5', '__tsAqs'].filter(k => W[k])
    const stay = { timeOut: 0, extendedTimeOut: 0 }
    if (old.length) return toast('旧的侧边栏脚本还开着，会和整合版抢同一个按钮。请关掉旧的酒馆助手脚本（测试0.16 / 测试0.15 等旧版 / 脚本 1～5），再刷新页面', 'warning', stay)
    if (btn) syncBtn()
    if (!btn || !btn.isConnected || !btn.firstElementChild) toast('右上角的按钮没有显示出来，请刷新页面', 'warning', stay)
  }
})()
// —— 右侧边栏（整合版）结束 ——


/* ==================== 左侧边栏（原 V.1.1-左侧边栏） ==================== */
/* 左侧边栏（合并版）：侧边栏框架、搜索聊天、新建、最近聊天、音乐播放器、歌词、羁绊小票机、导入 */
;(function () {
  const W = (window.parent && window.parent !== window) ? window.parent : window
  const D = W.document, root = D.documentElement
  // 重复运行时先卸下旧的（包括拆分版留下的）
  try { if (W.__tsLeft) W.__tsLeft.destroy() } catch (e) {}
  try { if (W.__tsImp) W.__tsImp.destroy() } catch (e) {}

  // ==================== 1. 基础 ====================
  // ---------- 1.1 通用工具 ----------
  const ctx = () => (W.SillyTavern && W.SillyTavern.getContext) ? W.SillyTavern.getContext() : null
  const S = () => {
    const c = ctx(); if (!c) return {}
    const e = c.extensionSettings
    if (!e.tsLeft || typeof e.tsLeft !== 'object') e.tsLeft = {}
    return e.tsLeft
  }
  const save = () => { const c = ctx(); if (c && c.saveSettingsDebounced) c.saveSettingsDebounced() }
  const $ = (s, el) => (el || D).querySelector(s)
  const $$ = (s, el) => [...(el || D).querySelectorAll(s)]
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&#34;', "'": '&#39;' }[c]))
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const toast = (t, k, o) => { if (W.toastr) W.toastr[k || 'info'](t, '', o) }
  const isOn = el => !!(el && el.classList.contains('on'))
  const hasChar = c => !!c && ((c.characterId !== undefined && c.characterId !== null && c.characterId !== '') || !!c.groupId)
  const uuid = () => (W.crypto && W.crypto.randomUUID) ? W.crypto.randomUUID() : 'r' + Date.now() + Math.random().toString(36).slice(2, 9)
  const p2 = n => String(n).padStart(2, '0')
  const fmtDate = d => `${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`
  const big = n => n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(n)
  // 去掉 html 标签，只留文字
  const plain = s => String(s || '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  // 中文每个字算 1，英文每个单词算 1
  function countWords(t) {
    const re = /[\u3400-\u9fff\uf900-\ufaff]/g
    return (t.match(re) || []).length + (t.replace(re, ' ').match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length
  }
  function parseDate(v) {
    if (v === undefined || v === null || v === '') return null
    if (typeof v === 'number') return new Date(v)
    const s = String(v)
    let t = Date.parse(s); if (!isNaN(t)) return new Date(t)
    t = Date.parse(s.replace(/\s*(\d{1,2}):(\d{2})\s*([ap]m)/i, ' $1:$2 $3')); if (!isNaN(t)) return new Date(t)
    const m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:\s*@\s*(\d{1,2})h\s*(\d{1,2})m)?/)
    if (m) return new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0))
    return null
  }
  const curChatId = () => { const c = ctx(); let id = ''; try { id = typeof c.getCurrentChatId === 'function' ? c.getCurrentChatId() : c.chatId } catch (e) {} return String(id || '').replace(/\.jsonl$/, '') }
  // 当前聊天的标签：角色头像文件名（群聊用群 id）+ 聊天文件名
  function curKey() {
    const c = ctx(); if (!hasChar(c)) return ''
    const who = c.groupId ? 'g:' + c.groupId : ((c.characters[c.characterId] || {}).avatar || '')
    const f = curChatId()
    return who && f ? who + '|' + f : ''
  }

  // ---------- 1.2 共用图标 ----------
  const CHAT_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 0 1-11.8 7L4 20l1.1-3.9A8 8 0 1 1 20 12z"/></svg>'
  const X_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  // 两个头像之间的心跳线
  const HB_PTS = '0,16 40,16 47,16 53,4 61,28 67,9 72,16 120,16'
  const HB_SVG = `<svg class="hb" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true"><polyline class="bg" points="${HB_PTS}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><polyline class="fg" pathLength="200" points="${HB_PTS}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`

  // ==================== 2. 样式 ====================
  const CSS = `
/* ===== 2.1 公用变量、动画和小件 ===== */
html{--tsl-a:max(var(--ts-pop-a,1),.3);--tsl-f:var(--ts-pop-fs,1)}
#tsl-side button,#tsl-pg button,#tsl-card button,#tsl-bond button,#tsl-io button{font-family:var(--font-main)!important;box-shadow:none!important;margin:0!important}
.tsl-empty{font-size:calc(12px * var(--tsl-f));color:var(--ts-name,var(--notes-text-secondary));padding:8px 4px}
mark.tsl-mk,#tsl-pg mark{background:var(--ts-q,rgba(255,210,120,.45))!important;color:var(--ts-strong)!important;border-radius:4px;padding:0 2px}
@keyframes tslDown{from{transform:translateY(-102%)}to{transform:none}}
@keyframes tslUp{from{transform:none}to{transform:translateY(-102%)}}
@keyframes tslFade{from{opacity:0}to{opacity:1}}

/* ===== 2.2 左上角圆形按钮：和右上角一样 ===== */
#tsl-btn,body.no-blur #tsl-btn{position:fixed!important;top:calc(env(safe-area-inset-top,0px) + 10px)!important;left:10px!important;right:auto!important;bottom:auto!important;
  width:30px!important;height:30px!important;min-width:0!important;border-radius:50%!important;z-index:4005!important;
  display:flex!important;align-items:center!important;justify-content:center!important;padding:0!important;margin:0!important;cursor:pointer!important;
  background:linear-gradient(rgba(var(--ts-accent-rgb,128,128,128),.10),rgba(var(--ts-accent-rgb,128,128,128),.10)),rgba(var(--ts-card-rgb,0,0,0),.4)!important;
  backdrop-filter:blur(15px)!important;-webkit-backdrop-filter:blur(15px)!important;
  border:1px solid rgba(var(--ts-accent-rgb,128,128,128),.28)!important;box-shadow:0 4px 16px var(--ts-shadow,rgba(0,0,0,.3))!important;color:var(--notes-text-primary)!important}
#tsl-btn svg{width:15px!important;height:15px!important;display:block!important}

/* ===== 2.3 侧边栏和弹出页面共用的底色：透明、模糊和侧边栏一致 ===== */
#tsl-side,#tsl-pg,#tsl-card,#tsl-io{background:rgba(var(--ts-bg-rgb,14,14,14),var(--tsl-a))!important;
  backdrop-filter:blur(var(--ts-pop-blur,0px))!important;-webkit-backdrop-filter:blur(var(--ts-pop-blur,0px))!important}
html.ts-night :is(#tsl-side,#tsl-pg,#tsl-card,#tsl-io){background:rgba(38,38,38,var(--tsl-a))!important}
@supports (color: color-mix(in srgb, red, blue)) {
  html.ts-night :is(#tsl-side,#tsl-pg,#tsl-card,#tsl-io){background:color-mix(in srgb,color-mix(in srgb,var(--notes-bg) 86%,#fff) calc(var(--tsl-a) * 100%),transparent)!important;
    --notes-bg-tertiary:color-mix(in srgb,var(--notes-bg) 76%,#fff)}
}

/* ===== 2.4 遮罩和侧边栏 ===== */
#tsl-scrim{position:fixed!important;inset:0!important;z-index:3999!important;background:rgba(0,0,0,.25)!important;opacity:0;pointer-events:none;transition:opacity .25s}
html.tsl-open #tsl-scrim{opacity:1;pointer-events:auto}
#tsl-dim{position:fixed!important;inset:0!important;z-index:4002!important;background:rgba(0,0,0,.3)!important;opacity:0;pointer-events:none;transition:opacity .25s}
#tsl-dim.on{opacity:1;pointer-events:auto}
#tsl-side,body.no-blur #tsl-side{position:fixed!important;top:0!important;left:0!important;right:auto!important;bottom:auto!important;
  width:min(78vw,360px)!important;min-width:min(260px,100vw)!important;max-width:100vw!important;
  height:var(--ts-vh,100dvh)!important;max-height:var(--ts-vh,100dvh)!important;min-height:0!important;
  margin:0!important;padding:env(safe-area-inset-top,0px) 0 0!important;z-index:4000!important;
  display:flex!important;flex-direction:column!important;box-sizing:border-box!important;overflow:hidden!important;
  color:var(--notes-text-primary)!important;border:none!important;border-radius:0 18px 18px 0!important;
  box-shadow:18px 0 48px -4px var(--ts-shadow3,rgba(0,0,0,.6))!important;font-family:var(--font-main)!important;
  transform:translateX(calc(-100% - 90px))!important;transition:transform .28s cubic-bezier(.2,.8,.2,1)!important}
html.tsl-open #tsl-side{transform:none!important}
#tsl-side .tsl-top{flex:none;height:55px}
/* 边距：和右侧边栏一样，页边距再加 8px */
#tsl-side .tsl-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;padding:4px calc(var(--ts-pop-mx,10px) + 8px) 0;
  -webkit-mask-image:linear-gradient(180deg,transparent 0,#000 12px,#000 calc(100% - 36px),transparent 100%);
  mask-image:linear-gradient(180deg,transparent 0,#000 12px,#000 calc(100% - 36px),transparent 100%)}
#tsl-side .tsl-scroll::after{content:'';display:block;height:calc(32px + env(safe-area-inset-bottom,0px))}
#tsl-side .tsl-sep{height:1px;margin:10px 2px 14px;transform:scaleY(.5);background:linear-gradient(90deg,transparent,var(--ts-dash,rgba(128,128,128,.6)) 25%,var(--ts-dash,rgba(128,128,128,.6)) 75%,transparent)}

/* ===== 2.5 顶部四个按钮：搜索、羁绊、新建、导入；图标没有底色，用主题色 ===== */
#tsl-side .tsl-acts{display:flex;justify-content:space-around;padding:2px 0 4px}
#tsl-side .tsl-act{display:flex!important;flex-direction:column;align-items:center;gap:6px;padding:0!important;border:none!important;background:none!important;cursor:pointer;
  color:var(--notes-text-secondary)!important;font-size:calc(11px * var(--tsl-f))!important}
#tsl-side .tsl-act i{width:32px;height:28px;display:flex;align-items:center;justify-content:center;background:none!important;border-radius:0;
  color:var(--ts-accent,var(--notes-text-primary))!important;font-size:20px;transition:opacity .15s,transform .15s}
#tsl-side .tsl-act:active i{opacity:.6;transform:scale(.92)}

/* ===== 2.6 搜索页：贴着屏幕顶部推下来 ===== */
#tsl-pg{position:fixed!important;top:0!important;left:0!important;right:0!important;z-index:4002!important;display:none;flex-direction:column;box-sizing:border-box;
  max-height:calc(100dvh - 20px);padding:calc(env(safe-area-inset-top,0px) + 48px) var(--ts-pop-mx,10px) 0;
  color:var(--notes-text-primary);font-family:var(--font-main);border-radius:0 0 20px 20px;box-shadow:0 20px 48px -6px var(--ts-shadow3,rgba(0,0,0,.6))}
#tsl-pg.on,#tsl-pg.out{display:flex}
#tsl-pg.on{animation:tslDown .3s cubic-bezier(.2,.8,.2,1) both}
#tsl-pg.out{animation:tslUp .24s cubic-bezier(.4,0,1,1) both;pointer-events:none}
#tsl-pg .h{display:flex;align-items:center;min-height:30px;margin:0 4px 10px}
#tsl-pg .h b{font-family:var(--font-display);font-size:18px;font-weight:700;line-height:24px;color:var(--ts-strong)}
#tsl-pg input.tsl-q{width:100%!important;box-sizing:border-box!important;margin:0 0 8px!important;padding:6px 10px!important;border-radius:10px!important;
  border:1px solid var(--notes-line-strong)!important;background:var(--notes-bg-secondary)!important;color:var(--ts-strong)!important;font-size:calc(13px * var(--tsl-f))!important;box-shadow:none!important}
#tsl-pg .body{flex:1 1 auto;min-height:0;overflow-y:auto;padding-bottom:40px}
#tsl-pg .fade{position:absolute;bottom:0;left:0;right:0;height:40px;pointer-events:none;border-radius:0 0 20px 20px;
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);background:linear-gradient(0deg,rgba(var(--ts-bg-rgb,14,14,14),var(--tsl-a)),rgba(var(--ts-bg-rgb,14,14,14),0));
  -webkit-mask-image:linear-gradient(0deg,#000 35%,transparent);mask-image:linear-gradient(0deg,#000 35%,transparent)}
#tsl-pg .tsl-hit{padding:9px 12px;margin-bottom:4px;border-radius:12px;border:1px solid var(--notes-line);background:var(--notes-bg-tertiary);cursor:pointer}
#tsl-pg .tsl-hit:active{background:var(--ts-accent-soft)}
#tsl-pg .tsl-hit .who{font-size:calc(11px * var(--tsl-f));color:var(--notes-text-secondary);margin-bottom:2px}
#tsl-pg .tsl-hit .sn{font-size:calc(12px * var(--tsl-f));line-height:1.5;color:var(--ts-text2,var(--notes-text-primary));word-break:break-word}

/* ===== 2.7 新建卡片：贴着屏幕顶部推下来，左右不占满 ===== */
#tsl-card{position:fixed!important;top:0!important;left:0!important;right:0!important;margin:0 auto!important;
  width:min(320px,calc(100vw - 24px))!important;z-index:4003!important;display:none;flex-direction:column;gap:14px;box-sizing:border-box;
  max-height:calc(var(--ts-vh,100dvh) - 20px);overflow-y:auto;padding:calc(env(safe-area-inset-top,0px) + 48px) 18px 18px;
  color:var(--notes-text-primary);font-family:var(--font-main);border-radius:0 0 20px 20px;box-shadow:0 20px 48px -6px var(--ts-shadow3,rgba(0,0,0,.6))}
#tsl-card.on,#tsl-card.out{display:flex}
#tsl-card.on{animation:tslDown .3s cubic-bezier(.2,.8,.2,1) both}
#tsl-card.out{animation:tslUp .24s cubic-bezier(.4,0,1,1) both;pointer-events:none}
#tsl-card .t{text-align:center;font-family:var(--font-display);font-size:calc(16px * var(--tsl-f));font-weight:700;color:var(--ts-strong);overflow-wrap:anywhere}
#tsl-card .btns{display:flex;justify-content:center;gap:12px}
#tsl-card .btns button{flex:0 1 120px;cursor:pointer;padding:9px 12px!important;border-radius:12px!important;border:1px solid var(--notes-line-strong)!important;
  background:var(--notes-bg-tertiary)!important;color:var(--ts-text2,var(--notes-text-primary))!important;font-size:calc(14px * var(--tsl-f))!important}
#tsl-card .btns button.pri{background:var(--ts-accent)!important;border-color:var(--ts-accent)!important;color:var(--ts-on-accent)!important;font-weight:600}
#tsl-card .line{display:flex;align-items:center;gap:10px;padding:0 4px;font-size:calc(13px * var(--tsl-f));color:var(--notes-text-secondary);cursor:pointer}
#tsl-card .line>span:first-child{flex:1}
#tsl-card .ts-sw{flex:none;position:relative;display:flex;align-items:center}
#tsl-card .ts-sw input{position:absolute!important;opacity:0!important;width:0!important;height:0!important;min-width:0!important;margin:0!important;border:none!important}
#tsl-card .ts-sw input::after{content:none!important;display:none!important}
#tsl-card .ts-sw>i{width:30px;height:17px;border-radius:9px;background:var(--notes-line-strong);position:relative;transition:background .2s;display:block}
#tsl-card .ts-sw>i::after{content:'';position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:50%;background:var(--notes-bg);transition:transform .2s}
#tsl-card .ts-sw input:checked+i{background:var(--ts-bad,#B2454A)}
#tsl-card .ts-sw input:checked+i::after{transform:translateX(13px)}
/* 「聊天记录」那一行：右边是导入聊天按钮 */
#tsl-card .sub{display:flex;align-items:center;gap:8px;font-size:calc(12px * var(--tsl-f));font-weight:600;color:var(--notes-text-secondary);margin:4px 4px -6px}
#tsl-card .sub>span{flex:1;min-width:0}
#tsl-card .sub .imp{flex:none;display:flex;align-items:center;gap:5px;cursor:pointer;padding:4px 10px!important;border-radius:8px!important;
  border:1px solid var(--notes-line-strong)!important;background:var(--notes-bg-tertiary)!important;color:var(--ts-text2,var(--notes-text-primary))!important;
  font-size:calc(12px * var(--tsl-f))!important;font-weight:400}
#tsl-card .sub .imp i{font-size:11px}
#tsl-card .chats{display:flex;flex-direction:column;flex:none;max-height:min(42vh,340px);overflow-y:auto;margin:0 -8px}
#tsl-card .cr{display:flex;align-items:center;gap:4px;padding:9px 6px 9px 10px;border-radius:10px;cursor:pointer}
#tsl-card .cr:active{background:var(--ts-accent-soft)}
#tsl-card .cr+.cr{box-shadow:0 -1px 0 var(--notes-line)}
#tsl-card .cr .tx{flex:1;min-width:0}
#tsl-card .cr .m{font-size:calc(13px * var(--tsl-f));color:var(--ts-text2,var(--notes-text-primary));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#tsl-card .cr.cur .m{color:var(--ts-accent);font-weight:600}
#tsl-card .cr .d{margin-top:2px;font-size:calc(11px * var(--tsl-f));color:var(--notes-text-tertiary)}
#tsl-card .cr button{flex:none;width:30px!important;height:30px!important;min-width:0!important;padding:0!important;border:none!important;background:none!important;cursor:pointer;
  display:flex;align-items:center;justify-content:center;color:var(--notes-text-secondary)!important;font-size:13px!important}
#tsl-card .cr button.del{color:var(--ts-bad,#B2454A)!important}

/* ===== 2.8 卡片里展开的确认框（删除聊天记录、清空羁绊） ===== */
.tsl-cfm{display:grid;grid-template-rows:0fr;transition:grid-template-rows .26s cubic-bezier(.2,.8,.2,1)}
.tsl-cfm.on{grid-template-rows:1fr}
.tsl-cfm>.in{overflow:hidden;min-height:0}
.tsl-cfm .bx{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:14px;border:1px solid var(--ts-bad,#B2454A);background:rgba(178,69,74,.08)}
.tsl-cfm .ct{text-align:center;font-size:calc(14px * var(--tsl-f));font-weight:700;color:var(--ts-strong)}
.tsl-cfm .info{text-align:center;font-size:calc(12px * var(--tsl-f));color:var(--notes-text-secondary);overflow-wrap:anywhere}
.tsl-cfm .cb{display:flex;justify-content:center;gap:10px}
.tsl-cfm .cb button{flex:0 1 110px;cursor:pointer;padding:8px 12px!important;margin:0!important;border-radius:10px!important;border:1px solid var(--notes-line-strong)!important;
  background:var(--notes-bg-tertiary)!important;color:var(--ts-text2,var(--notes-text-primary))!important;font-size:calc(13px * var(--tsl-f))!important;box-shadow:none!important;font-family:var(--font-main)!important}
.tsl-cfm .cb button.bad{background:var(--ts-bad,#B2454A)!important;border-color:var(--ts-bad,#B2454A)!important;color:#fff!important}
#tsl-card .tsl-cfm{margin-top:-14px}
#tsl-card .tsl-cfm .bx{margin-top:14px}
#tsl-bond .tk .tsl-cfm .bx{margin:10px 0;background:var(--notes-bg)}

/* ===== 2.9 唱片：缩到 86% 居中，中心空心，转动时有明暗变化 ===== */
#tsl-side .tsl-player{position:relative}
#tsl-side .tsl-stage{position:relative;width:86%;aspect-ratio:1.4/1;margin:6px auto 14px}
#tsl-side .cover{position:absolute;left:0;top:0;width:71.4%;aspect-ratio:1/1;border-radius:12px;z-index:2;
  background-image:linear-gradient(135deg,rgba(var(--ts-accent-rgb,128,128,128),.65),rgba(var(--ts-accent-rgb,128,128,128),.15));
  background-size:cover;background-position:center;box-shadow:0 10px 24px rgba(0,0,0,.35);
  display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,.75);font-size:30px}
#tsl-side .cover.has i{display:none}
#tsl-side .disc{position:absolute;left:32.1%;top:2.5%;width:67.9%;aspect-ratio:1/1;border-radius:50%;z-index:1;filter:drop-shadow(0 8px 14px rgba(0,0,0,.4))}
#tsl-side .vinyl{position:absolute;inset:0;border-radius:50%;
  background:radial-gradient(circle closest-side,transparent 0 17.5%,rgba(255,255,255,.4) 18%,rgba(255,255,255,.12) 19.5%,transparent 20% 33.5%,rgba(255,255,255,.3) 34%,rgba(255,255,255,.08) 39.4%,transparent 40%),
    radial-gradient(circle closest-side,transparent 0 40%,#c8cbd0 40%,#a7abb2 55%,#8f939a 55.6%,#b5b8be 56.4%,#a9adb3 72%,#8e9299 72.6%,#b8bbc1 73.4%,#a2a6ad 88%,#8f939a 88.6%,#b0b3b9 89.4%,#979ba2 98%,#6f737a 100%);
  animation:tslSpin 9s linear infinite;animation-play-state:paused}
#tsl-side .vinyl::before{content:'';position:absolute;inset:0;border-radius:50%;
  background:repeating-radial-gradient(circle closest-side,rgba(0,0,0,.10) 0 .7%,rgba(255,255,255,.08) .7% 1.4%);
  -webkit-mask:radial-gradient(circle closest-side,transparent 0 40%,#000 40.5%);mask:radial-gradient(circle closest-side,transparent 0 40%,#000 40.5%)}
/* 跟着唱片一起转：一侧偏亮、一侧偏暗，加几道细纹 */
#tsl-side .vinyl .spk{position:absolute;inset:0;border-radius:50%;
  background:conic-gradient(from 0deg,transparent 0 30deg,rgba(255,255,255,.22) 55deg,transparent 85deg 200deg,rgba(0,0,0,.16) 235deg,transparent 270deg),
    repeating-conic-gradient(from 0deg,transparent 0 13deg,rgba(255,255,255,.16) 13deg 14deg,transparent 14deg 27deg,rgba(0,0,0,.10) 27deg 28deg);
  -webkit-mask:radial-gradient(circle closest-side,transparent 0 41%,#000 46%,#000 94%,transparent 99%);mask:radial-gradient(circle closest-side,transparent 0 41%,#000 46%,#000 94%,transparent 99%)}
/* 不动的反光 */
#tsl-side .disc::after{content:'';position:absolute;inset:0;border-radius:50%;pointer-events:none;mix-blend-mode:overlay;
  background:conic-gradient(from 30deg,transparent 0 6%,rgba(255,255,255,.55) 11%,transparent 17% 47%,rgba(255,255,255,.4) 58%,transparent 64% 100%);
  -webkit-mask:radial-gradient(circle closest-side,transparent 0 40%,#000 40.5%);mask:radial-gradient(circle closest-side,transparent 0 40%,#000 40.5%)}
#tsl-side .tsl-player.playing .vinyl{animation-play-state:running}
@keyframes tslSpin{to{transform:rotate(360deg)}}
#tsl-side .arm{position:absolute;right:1%;top:4%;width:24%;aspect-ratio:60/140;z-index:3;transform-origin:76.7% 10%;transform:rotate(-15deg);
  transition:transform .6s cubic-bezier(.3,.7,.3,1);filter:drop-shadow(0 4px 6px rgba(0,0,0,.35))}
#tsl-side .tsl-player.playing .arm{transform:rotate(0)}

/* ===== 2.10 控制栏：直接排在侧边栏上，按钮用主题色，只有搜索栏是主题色色条 ===== */
#tsl-side .tsl-box{position:relative;z-index:2;padding:2px 2px 0!important;border:none!important;border-radius:0!important;background:none!important;
  backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important;color:var(--notes-text-primary)!important}
#tsl-side .tsl-box .meta{min-width:0;padding-right:76px}
#tsl-side .tsl-box .meta .tt{display:block;font-size:calc(15px * var(--tsl-f));font-weight:600;line-height:1.35;color:var(--ts-strong)!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#tsl-side .tsl-box .meta .ar{display:block;margin-top:1px;font-size:calc(8px * var(--tsl-f));color:var(--notes-text-secondary)!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 进度条：已播放和圆点是主题色，按住圆点可以拖动 */
#tsl-side .tsl-box .prog{position:relative;height:20px;margin:6px 0 0;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none}
#tsl-side .tsl-box .prog::before{content:'';position:absolute;left:0;right:0;top:8px;height:4px;border-radius:2px;background:var(--notes-line-strong)}
#tsl-side .tsl-box .prog i{position:absolute;left:0;top:8px;height:4px;width:0;border-radius:2px;background:var(--ts-accent)}
#tsl-side .tsl-box .prog i::after{content:'';position:absolute;right:-6px;top:50%;width:12px;height:12px;margin-top:-6px;border-radius:50%;
  background:var(--ts-accent);box-shadow:0 1px 4px rgba(0,0,0,.35);transform:scale(.8);transition:transform .15s}
#tsl-side .tsl-box .prog.drag i::after{transform:scale(1.25)}
#tsl-side .tsl-box .tm{display:flex;justify-content:space-between;font-size:calc(10px * var(--tsl-f));color:var(--notes-text-tertiary)}
/* 播放按钮：主题色，没有底色；播放 / 暂停是同一个按钮 */
#tsl-side .tsl-box .ctl{display:flex;align-items:center;justify-content:space-between;margin-top:4px;padding:0 4px}
#tsl-side .tsl-box .ctl button{position:relative;flex:none;width:28px!important;height:28px!important;min-width:0!important;padding:0!important;border:none!important;
  border-radius:50%!important;background:none!important;color:var(--ts-accent)!important;font-size:13px!important;cursor:pointer;display:flex;align-items:center;justify-content:center}
#tsl-side .tsl-box .ctl button.pp{width:34px!important;height:34px!important;background:none!important;color:var(--ts-accent)!important;font-size:20px!important;box-shadow:none!important}
#tsl-side .tsl-box .ctl button.gear{opacity:.6;font-size:12px!important}
#tsl-side .tsl-box .ctl button sup{position:absolute;right:2px;top:3px;font-size:8px;font-weight:700;line-height:1}
/* 搜索栏：唯一的主题色色条，收藏小票从它下面露出来 */
#tsl-side .tsl-box .sq{display:flex;align-items:center;gap:4px;margin-top:8px;padding:4px;border-radius:12px;background:var(--ts-accent)}
#tsl-side .tsl-box .sq button.sm{flex:none;width:30px!important;height:30px!important;min-width:0!important;padding:0!important;border:none!important;border-radius:9px!important;
  background:none!important;color:var(--ts-on-accent)!important;font-size:13px!important;cursor:pointer;display:flex;align-items:center;justify-content:center}
#tsl-side .tsl-box .sq input.tsl-sq{flex:1 1 auto!important;width:auto!important;min-width:0!important;box-sizing:border-box!important;margin:0!important;padding:6px 10px!important;border-radius:9px!important;
  border:1px solid transparent!important;background:rgba(var(--ts-bg-rgb,14,14,14),.92)!important;color:var(--ts-strong)!important;font-size:calc(13px * var(--tsl-f))!important;box-shadow:none!important}
/* 歌词按钮：右上角，平时灰色，打开后「词」是主题色 */
#tsl-side .lrw{position:absolute;top:0;right:0;z-index:2;display:flex;align-items:center;gap:2px;margin:0}
#tsl-side .lrw button{width:22px!important;height:22px!important;min-width:0!important;padding:0!important;border:none!important;border-radius:7px!important;background:none!important;
  color:var(--notes-text-secondary)!important;font-size:9px!important;cursor:pointer;display:flex;align-items:center;justify-content:center}
#tsl-side .lrw .lz{opacity:.7}
#tsl-side .lrw .lt{font-size:11px!important}
#tsl-side .lrw .lt b{font-weight:700}
#tsl-side .lrw .lt.on{background:rgba(var(--ts-accent-rgb,128,128,128),.15)!important;color:var(--ts-accent)!important}


/* ===== 2.11 顶端歌词：三行，中间是主题色；不受聊天区毛玻璃影响 ===== */
#tsl-lrc{position:fixed!important;top:calc(env(safe-area-inset-top,0px) + 2px)!important;left:48px!important;right:48px!important;bottom:auto!important;z-index:4004!important;
  display:none!important;flex-direction:column;align-items:center;justify-content:center;margin:0!important;padding:0!important;pointer-events:none!important;
  background:none!important;border:none!important;box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;-webkit-mask:none!important;mask:none!important;
  font-family:var(--font-main);text-align:center}
#tsl-lrc.on{display:flex!important}
#tsl-lrc .l{max-width:100%;min-height:1.3em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.3;color:var(--ts-strong,#fff);filter:none!important;
  text-shadow:0 0 6px rgba(var(--ts-bg-rgb,0,0,0),.9),0 0 2px rgba(var(--ts-bg-rgb,0,0,0),.9)}
#tsl-lrc .l.c{font-size:var(--tsl-lfs,14px);font-weight:700;color:var(--ts-accent,#fff)}
/* 上下两句：不模糊，只做透明度渐变，靠外淡、靠中间实 */
#tsl-lrc .l.e{font-size:calc(var(--tsl-lfs,14px) * .8);opacity:.75}
#tsl-lrc .l.e:first-child{-webkit-mask-image:linear-gradient(0deg,#000 25%,rgba(0,0,0,.3));mask-image:linear-gradient(0deg,#000 25%,rgba(0,0,0,.3))}
#tsl-lrc .l.e:last-child{-webkit-mask-image:linear-gradient(180deg,#000 25%,rgba(0,0,0,.3));mask-image:linear-gradient(180deg,#000 25%,rgba(0,0,0,.3))}
#tsl-lrc.mv{animation:tslLrcUp .35s ease}
@keyframes tslLrcUp{from{transform:translateY(6px);opacity:.6}to{transform:none;opacity:1}}

/* ===== 2.12 歌曲小票：平时露出一截，点开显示收藏；搜网易云时显示搜索结果；也用来换封面 ===== */
#tsl-side .tsl-rcpt{position:relative;z-index:1;margin:-14px 10px 20px}
#tsl-side .tsl-rcpt>.in{max-height:44px;overflow:hidden;background:var(--notes-bg-secondary);border:1px solid var(--notes-line);border-top:none;border-bottom:none;
  transition:max-height .34s cubic-bezier(.2,.8,.2,1)}
#tsl-side .tsl-rcpt::after{content:'';position:absolute;left:0;right:0;bottom:-6px;height:6px;
  background:linear-gradient(135deg,var(--notes-bg-secondary) 33%,transparent 33%) 0 0/10px 10px repeat-x,linear-gradient(225deg,var(--notes-bg-secondary) 33%,transparent 33%) 0 0/10px 10px repeat-x}
#tsl-side .paper{padding:14px 10px 8px}
#tsl-side .rh{display:flex;align-items:center;gap:6px;height:30px;cursor:pointer;font-size:calc(12px * var(--tsl-f));font-weight:600;color:var(--notes-text-secondary)}
#tsl-side .rh .n{flex:1}
#tsl-side .rh .c{font-weight:400;color:var(--notes-text-tertiary)}
#tsl-side .rh .ch{flex:none;width:20px;text-align:center;font-size:10px;transition:transform .25s}
#tsl-side .tsl-rcpt.open .rh .ch{transform:rotate(180deg)}
#tsl-side .rb .tsl-song{border-radius:0;border-bottom:1px dashed var(--notes-line)}
#tsl-side .rb .tsl-song:last-child{border-bottom:none}
#tsl-side .rf{display:flex;justify-content:flex-end;padding-top:2px}
#tsl-side .rf .pen{width:26px!important;height:26px!important;min-width:0!important;padding:0!important;border:none!important;background:none!important;
  cursor:pointer;color:var(--notes-text-tertiary)!important;font-size:11px!important;display:flex;align-items:center;justify-content:center}
#tsl-side .paper.edit .rf .pen{color:var(--ts-accent)!important}
#tsl-side .paper:not(.edit) :is(.g,.del){display:none!important}
#tsl-side .paper.flt .g{display:none!important}
#tsl-side .cv{display:flex;flex-direction:column;gap:8px;padding:4px 0 2px}
#tsl-side .cv .row{display:flex;gap:8px;align-items:center}
#tsl-side .cv input[type=text]{flex:1 1 auto!important;width:auto!important;min-width:0!important;margin:0!important;padding:7px 10px!important;border-radius:10px!important;
  border:1px solid var(--notes-line-strong)!important;background:var(--notes-bg)!important;color:var(--ts-strong)!important;font-size:calc(13px * var(--tsl-f))!important}
#tsl-side .cv button{flex:1;cursor:pointer;padding:8px!important;border-radius:10px!important;border:1px solid var(--notes-line-strong)!important;
  background:var(--notes-bg-tertiary)!important;color:var(--ts-text2,var(--notes-text-primary))!important;font-size:calc(13px * var(--tsl-f))!important;
  display:flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap}
#tsl-side .cv button.sm{flex:none;padding:8px 14px!important}
#tsl-side .cv button.pri{background:var(--ts-accent)!important;border-color:var(--ts-accent)!important;color:var(--ts-on-accent)!important;font-weight:600}
#tsl-side .crop{position:relative;width:200px;height:200px;margin:0 auto;border-radius:12px;overflow:hidden;touch-action:none;cursor:grab;background:#000}
#tsl-side .crop img{position:absolute;left:0;top:0;max-width:none!important;max-height:none!important;user-select:none;-webkit-user-select:none;pointer-events:none}
#tsl-side .cv .hint{text-align:center;font-size:calc(11px * var(--tsl-f));color:var(--notes-text-tertiary)}

/* ===== 2.13 歌曲条目：没有方框；编辑模式下点歌名可以改歌名和歌手 ===== */
#tsl-side .tsl-song{display:flex;align-items:center;gap:8px;padding:7px 4px;border-radius:10px;cursor:pointer;transition:background .15s}
#tsl-side .tsl-song:active{background:var(--ts-accent-soft)}
#tsl-side .tsl-song.drag{opacity:.5}
#tsl-side .tsl-song .tx{flex:1;min-width:0}
#tsl-side .tsl-song .nm{font-size:calc(13px * var(--tsl-f));color:var(--ts-text2,var(--notes-text-primary));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#tsl-side .tsl-song.on .nm{color:var(--ts-accent);font-weight:600}
#tsl-side .tsl-song .ar{margin-top:2px;font-size:calc(11px * var(--tsl-f));color:var(--notes-text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#tsl-side .tsl-song .try{flex:none;font-size:calc(10px * var(--tsl-f));line-height:16px;padding:0 6px;border-radius:6px;background:var(--notes-line);color:var(--notes-text-secondary)}
#tsl-side .tsl-song :is(.add,.del){flex:none;width:28px!important;height:28px!important;min-width:0!important;padding:0!important;border:none!important;background:none!important;
  cursor:pointer;color:var(--notes-text-secondary)!important;font-size:13px!important;display:flex;align-items:center;justify-content:center}
#tsl-side .tsl-song .g{flex:none;width:20px;padding:6px 0;text-align:center;font-size:11px;color:var(--notes-text-tertiary);cursor:grab;touch-action:none}
/* 编辑模式：歌名下面有虚线，提示可以点 */
#tsl-side .paper.edit .tsl-song .tx{cursor:text}
#tsl-side .paper.edit .tsl-song .nm{text-decoration:underline dashed var(--notes-line-strong);text-underline-offset:3px}
/* 改歌名和歌手的输入框 */
#tsl-side .tsl-sed{display:flex;flex-direction:column;gap:6px;padding:8px 4px;border-bottom:1px dashed var(--notes-line)}
#tsl-side .rb .tsl-sed:last-child{border-bottom:none}
#tsl-side .tsl-sed input{width:100%!important;box-sizing:border-box!important;margin:0!important;padding:6px 10px!important;border-radius:9px!important;
  border:1px solid var(--notes-line-strong)!important;background:var(--notes-bg)!important;color:var(--ts-strong)!important;font-size:calc(13px * var(--tsl-f))!important;box-shadow:none!important}
#tsl-side .tsl-sed input[data-seda]{font-size:calc(12px * var(--tsl-f))!important}
#tsl-side .tsl-sed input::placeholder{color:var(--notes-text-tertiary)!important;opacity:1!important}
#tsl-side .tsl-sed .row{display:flex;justify-content:flex-end;gap:8px}
#tsl-side .tsl-sed button{cursor:pointer;padding:5px 14px!important;border-radius:9px!important;border:1px solid var(--notes-line-strong)!important;
  background:var(--notes-bg-tertiary)!important;color:var(--ts-text2,var(--notes-text-primary))!important;font-size:calc(12px * var(--tsl-f))!important}
#tsl-side .tsl-sed button.pri{background:var(--ts-accent)!important;border-color:var(--ts-accent)!important;color:var(--ts-on-accent)!important;font-weight:600}

/* ===== 2.14 最近聊天 ===== */
#tsl-side .tsl-sub{display:flex;align-items:center;gap:6px;padding:6px 0;cursor:pointer;font-size:calc(14px * var(--tsl-f));font-weight:600;color:var(--notes-text-primary)}
#tsl-side .tsl-sub .n{flex:1}
#tsl-side .tsl-sub .ch{flex:none;width:22px;text-align:center;font-size:10px;color:var(--notes-text-secondary);transition:transform .2s}
#tsl-side .tsl-sub.op .ch{transform:rotate(90deg)}
#tsl-side .tsl-rec{display:none;flex-direction:column;padding:2px 0 4px}
#tsl-side .tsl-sub.op+.tsl-rec{display:flex}
#tsl-side .rr{display:flex;align-items:center;gap:10px;padding:7px 2px 7px 4px;border-radius:10px;cursor:pointer}
#tsl-side .rr:active{background:var(--ts-accent-soft)}
#tsl-side .rr .av{flex:none;width:34px;height:34px;border-radius:50%;overflow:hidden;background:var(--notes-bg-tertiary);display:flex;align-items:center;justify-content:center;color:var(--notes-text-tertiary);font-size:13px}
#tsl-side .rr .av img{width:100%;height:100%;object-fit:cover;display:block;border:none!important;border-radius:50%!important}
#tsl-side .rr .tx{flex:1;min-width:0}
#tsl-side .rr .m{font-size:calc(13px * var(--tsl-f));color:var(--ts-text2,var(--notes-text-primary));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#tsl-side .rr.cur .m{color:var(--ts-accent);font-weight:600}
#tsl-side .rr .d{margin-top:2px;font-size:calc(11px * var(--tsl-f));color:var(--notes-text-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#tsl-side .rr button{flex:none;width:28px!important;height:28px!important;min-width:0!important;padding:0!important;border:none!important;background:none!important;
  cursor:pointer;color:var(--notes-text-tertiary)!important;font-size:12px!important;display:flex;align-items:center;justify-content:center}
#tsl-side .rr button.pin.on{color:var(--ts-accent)!important}

/* ===== 2.15 羁绊小票机：贴着屏幕顶部，三层叠放（上半截机身 / 小票 / 出纸口和下半截机身） ===== */
/* 外层铺满屏幕，点空白处关闭；没有底板 */
#tsl-bond{position:fixed!important;top:0!important;left:0!important;right:0!important;bottom:auto!important;height:var(--ts-vh,100dvh)!important;
  z-index:4003!important;display:none!important;flex-direction:column!important;align-items:center!important;justify-content:flex-start!important;box-sizing:border-box!important;margin:0!important;
  padding:calc(env(safe-area-inset-top,0px) + 12px) 16px calc(env(safe-area-inset-bottom,0px) + 16px)!important;background:transparent!important;transform:none!important;
  --tsl-pp:#FFFFFF;--tsl-pi:#2B2B2B;--tsl-pm:#8A8A8A;--tsl-pl:#D6D6D6;--tsl-pa:var(--ts-accent,#555)}
html.ts-night #tsl-bond{--tsl-pp:#E2E2E2;--tsl-pi:#222222;--tsl-pm:#6E6E6E;--tsl-pl:#BDBDBD;--tsl-pa:#555555}
@supports (color: color-mix(in srgb, red, blue)) { html.ts-night #tsl-bond{--tsl-pa:color-mix(in srgb,var(--ts-accent) 45%,#000)} }
#tsl-bond.on,#tsl-bond.out{display:flex!important}
#tsl-bond.out{pointer-events:none}
#tsl-bond .pm{position:relative;display:flex;flex-direction:column;width:min(330px,100%);max-height:100%;min-height:0;color:var(--notes-text-primary);font-family:var(--font-main);text-align:left}
#tsl-bond.on .pm{animation:tslMIn .28s cubic-bezier(.2,.8,.2,1) both}
#tsl-bond.out .pm{animation:tslMOut .18s ease both}
@keyframes tslMIn{from{opacity:0;transform:translateY(-16px)}to{opacity:1;transform:none}}
@keyframes tslMOut{from{opacity:1;transform:none}to{opacity:0;transform:translateY(-10px)}}
/* 最上层：出纸口以上的机身，有标题、按钮、类型下拉栏和日期输入框 */
#tsl-bond .ma{flex:none;position:relative;z-index:3;overflow:visible;padding:10px 12px 12px;border-radius:16px 16px 4px 4px;background:var(--ts-accent);color:var(--ts-on-accent);
  box-shadow:0 6px 10px -6px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.18)}
#tsl-bond .mh{display:flex;align-items:center;gap:2px;margin-bottom:10px}
#tsl-bond .mh .mt{flex:1;display:flex;align-items:center;gap:6px;font-size:calc(13px * var(--tsl-f));font-weight:700;letter-spacing:.08em}
#tsl-bond .mh button{width:28px!important;height:28px!important;min-width:0!important;padding:0!important;border:none!important;background:none!important;border-radius:50%!important;
  color:var(--ts-on-accent)!important;opacity:.85;font-size:13px!important;cursor:pointer;display:flex;align-items:center;justify-content:center}
#tsl-bond .min{display:flex;align-items:center;gap:6px}
#tsl-bond .min input{flex:1 1 auto!important;width:auto!important;min-width:0!important;margin:0!important;padding:6px 10px!important;border-radius:10px!important;border:none!important;
  background:rgba(var(--ts-bg-rgb,14,14,14),.92)!important;color:var(--ts-strong)!important;font-size:calc(13px * var(--tsl-f))!important;box-shadow:none!important}
#tsl-bond .min input::placeholder{color:var(--notes-text-tertiary)!important;opacity:1!important}
#tsl-bond .min .go{flex:none;padding:6px 12px!important;border-radius:10px!important;border:1px solid rgba(255,255,255,.35)!important;background:rgba(0,0,0,.18)!important;
  color:var(--ts-on-accent)!important;font-size:calc(13px * var(--tsl-f))!important;font-weight:600;cursor:pointer}
/* 类型下拉栏：约会、接吻、爱爱 */
#tsl-bond .dd{position:relative;flex:none}
#tsl-bond .ddb{display:flex;align-items:center;gap:6px;height:30px;padding:0 8px!important;border:none!important;border-radius:10px!important;
  background:rgba(var(--ts-bg-rgb,14,14,14),.92)!important;color:var(--ts-strong)!important;font-size:calc(13px * var(--tsl-f))!important;cursor:pointer;white-space:nowrap}
#tsl-bond .dd .bi{color:inherit!important;flex:0 0 16px!important;width:16px;height:16px;font-size:13px}
#tsl-bond .dd .bi svg{width:16px;height:16px}
#tsl-bond .ddb>i{font-size:9px;opacity:.6;transition:transform .2s}
#tsl-bond .dd.op .ddb>i{transform:rotate(180deg)}
#tsl-bond .ddm{position:absolute;left:0;top:calc(100% + 4px);z-index:20;min-width:100%;display:flex;flex-direction:column;padding:4px;box-sizing:border-box;border-radius:12px;
  background:rgba(var(--ts-bg-rgb,14,14,14),.97);box-shadow:0 8px 20px rgba(0,0,0,.35);opacity:0;transform:translateY(-4px);pointer-events:none;transition:opacity .15s,transform .15s}
#tsl-bond .dd.op .ddm{opacity:1;transform:none;pointer-events:auto}
#tsl-bond .ddm button{display:flex;align-items:center;gap:8px;padding:7px 10px!important;border:none!important;border-radius:8px!important;background:none!important;
  color:var(--ts-strong)!important;font-size:calc(13px * var(--tsl-f))!important;cursor:pointer;white-space:nowrap}
#tsl-bond .ddm button.on{background:var(--ts-accent-soft)!important}
/* 最下层：出纸口和下半截机身 */
#tsl-bond .mb{flex:none;position:relative;z-index:1;height:24px;margin-top:-4px;border-radius:0 0 14px 14px;
  background:linear-gradient(rgba(0,0,0,.1),rgba(0,0,0,.1)),var(--ts-accent);box-shadow:0 10px 18px -8px rgba(0,0,0,.5)}
#tsl-bond .mb::before{content:'';position:absolute;left:10px;right:10px;top:4px;height:8px;border-radius:0 0 4px 4px;background:rgba(0,0,0,.45);box-shadow:inset 0 3px 4px rgba(0,0,0,.5)}

/* 中间层：小票，夹在两块机身之间，从出纸口吐出来；滚动时往口里收 */
#tsl-bond .tk{flex:1 1 auto;min-height:0;overflow-y:auto;position:relative;z-index:2;margin:-20px 14px 0;padding:0 0 10px}
#tsl-bond .tp{position:relative;padding:20px 16px 14px;background:var(--tsl-pp);color:var(--tsl-pi);text-align:left;box-shadow:0 6px 14px -8px rgba(0,0,0,.5)}
#tsl-bond .tp.pr{animation:tslPrint 1s cubic-bezier(.25,.8,.3,1) both}
@keyframes tslPrint{from{transform:translateY(-100%)}to{transform:none}}
#tsl-bond .tp::after{content:'';position:absolute;left:0;right:0;bottom:-6px;height:6px;
  background:linear-gradient(135deg,var(--tsl-pp) 33%,transparent 33%) 0 0/10px 10px repeat-x,linear-gradient(225deg,var(--tsl-pp) 33%,transparent 33%) 0 0/10px 10px repeat-x}
#tsl-bond .hd{display:flex;flex-direction:column;align-items:center;gap:8px}
#tsl-bond .avs{display:flex;align-items:center;justify-content:center;gap:6px;width:100%}
#tsl-bond .av{flex:none;width:50px;height:50px;border-radius:50%;overflow:hidden;background:var(--tsl-pl);display:flex;align-items:center;justify-content:center;color:var(--tsl-pm);font-size:18px}
#tsl-bond .av img{width:100%;height:100%;object-fit:cover;display:block;border:none!important;border-radius:50%!important}
#tsl-bond .hb{flex:1 1 auto;max-width:110px;height:30px;color:var(--tsl-pa);overflow:visible}
#tsl-bond .hb .bg{opacity:.25}
#tsl-bond .hb .fg{stroke-dasharray:60 140;animation:tslBeat 1.8s linear infinite}
@keyframes tslBeat{from{stroke-dashoffset:200}to{stroke-dashoffset:0}}
#tsl-bond .hd .nm{font-family:var(--font-display);font-size:calc(15px * var(--tsl-f));font-weight:700;color:var(--tsl-pi);text-align:center;overflow-wrap:anywhere}
#tsl-bond .dl{margin:12px 0 10px;border-top:1px dashed var(--tsl-pl)}
/* 统计行：图标固定 18px 宽，文字撑满中间，数字靠右 */
#tsl-bond .rows{display:flex;flex-direction:column;gap:10px}
#tsl-bond .r{display:flex;align-items:center;gap:10px;font-size:calc(13px * var(--tsl-f));color:var(--tsl-pi)}
#tsl-bond .r .lb{flex:1 1 auto;min-width:0;text-align:left}
#tsl-bond .r .v{flex:none;font-weight:700;color:var(--tsl-pa);font-variant-numeric:tabular-nums}
#tsl-bond .ic,#tsl-bond .bi{flex:0 0 18px!important;width:18px;height:18px;margin:0;padding:0;display:inline-flex;align-items:center;justify-content:center;
  font-size:14px;line-height:1;color:var(--tsl-pm)}
#tsl-bond .bi svg{width:18px;height:18px;display:block}
#tsl-bond .r .bi[data-bi]{cursor:pointer;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:manipulation}
#tsl-bond .bi.bump{animation:tslBump .35s ease}
@keyframes tslBump{50%{transform:scale(1.35);color:var(--tsl-pa)}}
#tsl-bond .gl{height:1px;margin:14px 0 12px;background:linear-gradient(90deg,transparent,#9A9A9A 20%,#9A9A9A 80%,transparent)}
/* 初次日期三行 */
#tsl-bond .fs{display:flex;flex-direction:column;gap:8px}
#tsl-bond .fr{display:flex;align-items:center;gap:10px;font-size:calc(12px * var(--tsl-f));color:var(--tsl-pm);cursor:pointer;text-align:left}
#tsl-bond .fr .lb{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
#tsl-bond .fr .bi{flex-basis:16px!important;width:16px;height:16px;font-size:12px}
#tsl-bond .fr .bi svg{width:16px;height:16px}
#tsl-bond .fr input{flex:1 1 auto!important;width:auto!important;min-width:0!important;margin:0!important;padding:4px 8px!important;border-radius:8px!important;
  border:1px solid var(--tsl-pl)!important;background:#fff!important;color:#222!important;font-size:calc(12px * var(--tsl-f))!important;box-shadow:none!important}
#tsl-bond .fr input::placeholder{color:#9A9A9A!important;opacity:1!important}
#tsl-bond .fr button{flex:none;padding:4px 10px!important;border-radius:8px!important;border:none!important;background:var(--tsl-pa)!important;color:#fff!important;font-size:calc(12px * var(--tsl-f))!important;cursor:pointer}
/* 条形码：小票宽度的 60%，居中 */
#tsl-bond .bc{width:60%;height:26px;margin:16px auto 4px;opacity:.5;
  background:repeating-linear-gradient(90deg,var(--tsl-pi) 0 2px,transparent 2px 3px,var(--tsl-pi) 3px 4px,transparent 4px 7px,var(--tsl-pi) 7px 10px,transparent 10px 11px)}
#tsl-bond .no{text-align:center;font-family:var(--font-mono);font-size:calc(10px * var(--tsl-f));color:var(--tsl-pm);letter-spacing:.05em}
/* 保存图片后的预览：长按保存 */
#tsl-bond .sv{position:fixed;inset:0;z-index:10;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;box-sizing:border-box;
  background:rgba(0,0,0,.65);pointer-events:auto;animation:tslFade .2s ease both}
#tsl-bond .sv img{max-width:100%;max-height:calc(100% - 48px);object-fit:contain;-webkit-touch-callout:default;-webkit-user-select:auto;user-select:auto}
#tsl-bond .sv span{color:#fff;font-size:12px;text-align:center}

/* ===== 2.16 导入窗口：浏览器模态对话框，固定在屏幕正中，底色和侧边栏一致（见 2.3） ===== */
#tsl-io{position:fixed!important;inset:0!important;margin:auto!important;transform:none!important;
  width:min(320px,calc(100vw - 40px))!important;max-width:none!important;min-width:0!important;
  height:fit-content!important;max-height:calc(100dvh - 60px)!important;min-height:0!important;
  padding:18px!important;box-sizing:border-box!important;border:none!important;border-radius:20px!important;outline:none!important;overflow:auto!important;
  color:var(--notes-text-primary)!important;font-family:var(--font-main);box-shadow:0 20px 48px -6px var(--ts-shadow3,rgba(0,0,0,.6))!important;display:none!important}
#tsl-io[open]{display:flex!important;flex-direction:column;gap:16px;animation:tslIoIn .22s cubic-bezier(.2,.8,.2,1) both}
@keyframes tslIoIn{from{opacity:0;scale:.94}to{opacity:1;scale:1}}
#tsl-io::backdrop{background:rgba(0,0,0,.25)}
#tsl-io .t{text-align:center;font-family:var(--font-display);font-size:calc(16px * var(--tsl-f));font-weight:700;color:var(--ts-strong)}
#tsl-io .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:16px 4px}
#tsl-io .grid button{display:flex!important;flex-direction:column;align-items:center;gap:6px;padding:0!important;border:none!important;background:none!important;
  cursor:pointer;color:var(--notes-text-secondary)!important;font-size:calc(12px * var(--tsl-f))!important;white-space:nowrap}
#tsl-io .grid button i{width:46px;height:46px;border-radius:50%;display:flex;align-items:center;justify-content:center;
  background:var(--notes-bg-tertiary);color:var(--notes-text-primary);font-size:17px;transition:background .15s}
#tsl-io .grid button:active i{background:var(--ts-accent-soft)}
#tsl-io .no{align-self:center;min-width:120px;cursor:pointer;padding:9px 12px!important;border-radius:12px!important;border:1px solid var(--notes-line-strong)!important;
  background:var(--notes-bg-tertiary)!important;color:var(--ts-text2,var(--notes-text-primary))!important;font-size:calc(14px * var(--tsl-f))!important}
`
  // ==================== 3. 侧边栏框架 ====================
  // ---------- 3.1 状态 ----------
  let btn = null, scrim = null, dim = null, side = null, pg = null, card = null, bondEl = null, mo = null
  let cfHost = null, cfFn = null
  // 最近聊天：刷新后默认展开；手动收起后，这次打开期间保持收起
  const memL = { rec: true }

  // ---------- 3.2 开关：左右两个侧边栏同时只开一个 ----------
  function syncLeft() {
    if (!btn) return
    const x = root.classList.contains('tsl-open') || isOn(pg) || isOn(card) || isOn(bondEl)
    const k = x ? 'x' : 'c'
    if (btn.dataset.s === k) return
    btn.dataset.s = k; btn.innerHTML = x ? X_SVG : CHAT_SVG; btn.title = x ? '收起' : '搜索和音乐'
  }
  function slide(el, v) {
    if (!el) return
    clearTimeout(el.__t)
    if (v) { el.classList.remove('out'); el.classList.add('on') }
    else if (el.classList.contains('on')) { el.classList.remove('on'); el.classList.add('out'); el.__t = setTimeout(() => el.classList.remove('out'), 260) }
    syncLeft()
  }
  function openLeft(v) {
    if (!side) return
    if (v && root.classList.contains('ts-open')) { const rs = $('#ts-scrim'); if (rs) rs.click(); else root.classList.remove('ts-open') }
    root.classList.toggle('tsl-open', v)
    if (v) { musicShow(); if (memL.rec) loadRec() } else musicHide()
    syncLeft()
  }
  function onBtn() {
    if (isOn(bondEl)) return bondClose()
    if (isOn(card)) return cardClose()
    if (isOn(pg)) return pgOpen(false)
    openLeft(!root.classList.contains('tsl-open'))
  }

  // ---------- 3.3 侧边栏界面：顶部四个按钮、播放器、最近聊天 ----------
  function build() {
    side.innerHTML = `<div class="tsl-top"></div><div class="tsl-scroll">
      <div class="tsl-acts">
        <button type="button" class="tsl-act" data-act="search"><i class="fa-solid fa-magnifying-glass"></i><span>搜索</span></button>
        <button type="button" class="tsl-act" data-act="stat"><i class="fa-solid fa-calendar-days"></i><span>羁绊</span></button>
        <button type="button" class="tsl-act" data-act="restart"><i class="fa-solid fa-comment-dots"></i><span>新建</span></button>
        <button type="button" class="tsl-act" data-act="import"><i class="fa-solid fa-file-import"></i><span>导入</span></button>
      </div>
      <div class="tsl-sep"></div>
      ${musicHtml()}
      <div class="tsl-sep"></div>
      <div class="tsl-sub${memL.rec ? ' op' : ''}" data-rec><span class="n">最近聊天</span><i class="fa-solid fa-chevron-right ch"></i></div>
      <div class="tsl-rec"><div class="tsl-empty">读取中…</div></div>
    </div>`
  }
  function onSide(e) {
    const t = e.target
    const a = t.closest('[data-act]')
    if (a) {
      const k = a.dataset.act
      if (k === 'search') return pgOpen(true)
      if (k === 'stat') return statOpen()
      if (k === 'restart') return rsOpen()
      if (k === 'import') return ioOpen()
    }
    const rh = t.closest('[data-rec]')
    if (rh) { memL.rec = !memL.rec; rh.classList.toggle('op', memL.rec); if (memL.rec) loadRec(); return }
    const ra = t.closest('[data-ra]'); if (ra) return recAct(ra)
    const rr = t.closest('.rr[data-rk]'); if (rr) return void openRecent(rr.dataset.rk)
    musicClick(e)
  }

  // ---------- 3.4 卡片里展开的确认框（删除聊天记录、清空羁绊共用） ----------
  function cfShow(host, title, info, fn) {
    if (!host) return
    if (cfHost && cfHost !== host) cfClose()
    clearTimeout(host.__t)
    host.innerHTML = `<div class="in"><div class="bx"><b class="ct">${esc(title)}</b>${info ? `<div class="info">${esc(info)}</div>` : ''}<div class="cb"><button type="button" class="bad" data-cf="ok">确定</button><button type="button" data-cf="no">取消</button></div></div></div>`
    cfHost = host; cfFn = fn
    void host.offsetHeight
    host.classList.add('on')
    setTimeout(() => { try { host.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) } catch (e) {} }, 280)
  }
  function cfClose() {
    if (!cfHost) return
    const h = cfHost; cfHost = null; cfFn = null
    h.classList.remove('on')
    clearTimeout(h.__t); h.__t = setTimeout(() => { h.innerHTML = '' }, 280)
  }
  function cfClick(e) {
    const b = e.target.closest && e.target.closest('[data-cf]'); if (!b) return false
    const fn = cfFn; cfClose()
    if (b.dataset.cf === 'ok' && fn) fn()
    return true
  }

  // ---------- 3.5 新建卡片、羁绊小票机的开关 ----------
  function cardShow(k, html) { card.dataset.k = k; card.innerHTML = html; card.scrollTop = 0; dim.classList.add('on'); slide(card, true) }
  function cardClose() { if (!isOn(card)) return; cfClose(); slide(card, false); if (!isOn(bondEl)) dim.classList.remove('on') }
  function bondShowEl(html) {
    if (!bondEl) return
    clearTimeout(bondEl.__t)
    bondEl.innerHTML = html
    bondEl.classList.remove('out'); bondEl.classList.add('on')
    dim.classList.add('on'); syncLeft()
  }
  function bondClose() {
    if (!isOn(bondEl)) return
    cfClose()
    const el = bondEl
    el.classList.remove('on'); el.classList.add('out')
    clearTimeout(el.__t); el.__t = setTimeout(() => el.classList.remove('out'), 220)
    if (!isOn(card)) dim.classList.remove('on')
    syncLeft()
  }
  // 当前用户头像
  function userAv() {
    const c = ctx()
    const sel = $('#user_avatar_block .avatar-container.selected')
    let f = sel && sel.getAttribute('imgfile')
    const ps = c && c.powerUserSettings && c.powerUserSettings.personas
    if (!f && ps) f = Object.keys(ps).find(k => ps[k] === c.name1)
    return f ? '/thumbnail?type=persona&file=' + encodeURIComponent(f) : ''
  }

  // ==================== 4. 搜索聊天 ====================
  // ---------- 4.1 打开搜索页、搜索当前聊天 ----------
  let qT = 0, hitT = 0
  function pgOpen(v) {
    if (!pg) return
    if (!v) return slide(pg, false)
    openLeft(false)
    const q = $('input', pg); q.value = ''; $('.body', pg).innerHTML = ''
    setTimeout(() => { slide(pg, true); setTimeout(() => { try { q.focus({ preventScroll: true }) } catch (e) {} }, 320) }, 180)
  }
  function searchChat(q) {
    const box = $('.body', pg); q = q.trim()
    if (!q) { box.innerHTML = ''; return }
    const c = ctx(), list = (c && c.chat) || [], lq = q.toLowerCase(), out = []
    for (let i = list.length - 1; i >= 0 && out.length < 50; i--) {
      const m = list[i]; if (!m) continue
      const t = plain(m.mes), k = t.toLowerCase().indexOf(lq); if (k < 0) continue
      const a = Math.max(0, k - 40), b = Math.min(t.length, k + q.length + 40)
      const sn = (a > 0 ? '…' : '') + esc(t.slice(a, k)) + '<mark>' + esc(t.slice(k, k + q.length)) + '</mark>' + esc(t.slice(k + q.length, b)) + (b < t.length ? '…' : '')
      out.push(`<div class="tsl-hit" data-mid="${i}"><div class="who">#${i} · ${esc(m.name || '')}</div><div class="sn">${sn}</div></div>`)
    }
    box.innerHTML = out.length ? out.join('') + (out.length >= 50 ? '<div class="tsl-empty">只显示最近 50 条，换个更具体的关键词试试</div>' : '') : '<div class="tsl-empty">没有找到</div>'
  }

  // ---------- 4.2 跳到那一层并标亮关键词 ----------
  async function reveal(id) {
    const find = () => $(`#chat .mes[mesid="${id}"]`)
    let m = find(); if (m) return m
    const c = ctx()
    if (c && typeof c.executeSlashCommandsWithOptions === 'function') {
      try { await c.executeSlashCommandsWithOptions('/chat-jump ' + id, { showOutput: false }) } catch (e) {}
      for (let i = 0; i < 30 && !(m = find()); i++) await wait(100)
    }
    for (let t = 0; !m && t < 60; t++) {
      const more = D.getElementById('show_more_messages'); if (!more) break
      const first = $('#chat > .mes')
      more.click()
      for (let w = 0; w < 30 && $('#chat > .mes') === first; w++) await wait(100)
      m = find()
    }
    return m
  }
  async function jumpTo(id, q) {
    pgOpen(false)
    const m = await reveal(id)
    if (!m) return toast('没能打开第 ' + id + ' 层', 'warning')
    m.scrollIntoView({ block: 'center', behavior: 'smooth' })
    if (q) markIn(m, q)
  }
  function markIn(m, q) {
    unmark()
    const tx = $('.mes_text', m) || m, lq = q.toLowerCase()
    const walker = D.createTreeWalker(tx, NodeFilter.SHOW_TEXT), nodes = []
    let n; while ((n = walker.nextNode())) if (n.nodeValue.toLowerCase().includes(lq)) nodes.push(n)
    for (const node of nodes) {
      const v = node.nodeValue, lv = v.toLowerCase(), frag = D.createDocumentFragment()
      let p = 0, k
      while ((k = lv.indexOf(lq, p)) >= 0) {
        frag.append(v.slice(p, k))
        const mk = D.createElement('mark'); mk.className = 'tsl-mk'; mk.textContent = v.slice(k, k + q.length); frag.append(mk)
        p = k + q.length
      }
      frag.append(v.slice(p)); node.replaceWith(frag)
    }
    clearTimeout(hitT); hitT = setTimeout(unmark, 5000)
  }
  function unmark() { $$('mark.tsl-mk').forEach(mk => { const p = mk.parentNode; mk.replaceWith(D.createTextNode(mk.textContent)); if (p) p.normalize() }) }
  function onPg(e) {
    const t = e.target
    if (e.type === 'input') { clearTimeout(qT); qT = setTimeout(() => searchChat(t.value), 250); return }
    if (e.type === 'keydown') { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing) { clearTimeout(qT); searchChat(t.value) } return }
    const hit = t.closest('.tsl-hit')
    if (hit) jumpTo(+hit.dataset.mid, ($('input', pg).value || '').trim())
  }

  // ==================== 5. 新建 ====================
  // ---------- 5.1 新建卡片和聊天记录列表 ----------
  let chats = [], impFile = null, impHook = null
  function rsOpen() {
    const c = ctx()
    if (!hasChar(c)) return toast('先打开一个角色的聊天', 'warning')
    openLeft(false)
    setTimeout(() => {
      cardShow('rs', `<b class="t">是否开启新的聊天？</b>
        <label class="line"><span>同时删除当前聊天记录</span><span class="ts-sw"><input type="checkbox" data-rs-del><i></i></span></label>
        <div class="btns"><button type="button" class="pri" data-cd="ok">确定</button><button type="button" data-cd="no">取消</button></div>
        <div class="tsl-cfm" data-cfm></div>
        <div class="sub"><span>聊天记录</span><button type="button" class="imp" data-ca="imp" title="导入聊天文件到当前角色"><i class="fa-solid fa-file-import"></i>导入聊天</button></div>
        <div class="chats"><div class="tsl-empty">读取中…</div></div>`)
      loadChats()
    }, 180)
  }
  const rsRow = x => `<div class="cr${x.cur ? ' cur' : ''}" data-f="${esc(x.file)}"><div class="tx"><div class="m">${esc(x.text || '（空）')}</div><div class="d">${esc(x.date)}${x.cur ? (x.date ? ' · ' : '') + '当前' : ''}</div></div><button type="button" data-ca="in" title="进入"><i class="fa-solid fa-right-to-bracket"></i></button><button type="button" class="del" data-ca="del" title="删除"><i class="fa-solid fa-trash-can"></i></button></div>`
  async function loadChats() {
    const c = ctx(), box = card && $('.chats', card); if (!box || !c) return
    const cur = curChatId()
    try {
      let list = []
      if (c.groupId) {
        const g = (c.groups || []).find(x => String(x.id) === String(c.groupId))
        list = ((g && g.chats) || []).slice().reverse().map(id => ({ file: String(id), text: String(id), date: '', cur: String(id) === cur }))
      } else {
        const ch = c.characters[c.characterId]
        const r = await fetch('/api/characters/chats', { method: 'POST', headers: c.getRequestHeaders(), body: JSON.stringify({ avatar_url: ch.avatar }) })
        if (!r.ok) throw new Error(r.status)
        let j = await r.json(); if (!Array.isArray(j)) j = Object.values(j || {})
        list = j.filter(x => x && x.file_name).map(x => {
          const f = String(x.file_name).replace(/\.jsonl$/, ''), d = parseDate(x.last_mes)
          return { file: f, text: plain(x.mes), date: d ? fmtDate(d) : String(x.last_mes || ''), t: d ? +d : 0, cur: f === cur }
        }).sort((a, b) => b.t - a.t)
      }
      chats = list
      box.innerHTML = list.length ? list.map(rsRow).join('') : '<div class="tsl-empty">没有聊天记录</div>'
    } catch (e) { box.innerHTML = '<div class="tsl-empty">读取聊天记录失败</div>' }
  }

  // ---------- 5.2 开新聊天、进入、删除 ----------
  // 开新聊天：借用酒馆自带的「开始新聊天」
  async function newChat() {
    const c = ctx(), before = curChatId()
    const changed = async () => { for (let i = 0; i < 40; i++) { if (curChatId() !== before) return true; await wait(100) } return false }
    try { if (typeof c.doNewChat === 'function') { await c.doNewChat({ deleteCurrentChat: false }); if (await changed()) return true } } catch (e) {}
    const opt = D.getElementById('option_start_new_chat')
    if (opt) {
      opt.click()
      for (let i = 0; i < 30; i++) {
        const ok = $('dialog[open] .popup-button-ok')
        if (ok) { const del = $('dialog[open] #del_chat_checkbox'); if (del) del.checked = false; ok.click(); break }
        await wait(100)
      }
      if (await changed()) return true
    }
    return false
  }
  async function delFile(f) {
    const c = ctx(), ch = c && !c.groupId && c.characters && c.characters[c.characterId]
    if (!ch) return false
    try { const r = await fetch('/api/chats/delete', { method: 'POST', headers: c.getRequestHeaders(), body: JSON.stringify({ chatfile: f + '.jsonl', avatar_url: ch.avatar }) }); return r.ok } catch (e) { return false }
  }
  async function rsGo() {
    const del = !!(($('[data-rs-del]', card) || {}).checked)
    const c = ctx(), old = curChatId(), grp = !!(c && c.groupId)
    cardClose()
    if (!(await newChat())) return toast('没能开启新聊天', 'error')
    if (del && grp) toast('群聊记录请在酒馆的「管理聊天文件」里删除', 'warning')
    else if (del && old) toast((await delFile(old)) ? '已开启新聊天，旧记录已删除' : '已开启新聊天，但旧记录没能删除', 'success')
    else toast('已开启新聊天', 'success')
  }
  async function enterChat(f) {
    const c = ctx()
    if (f === curChatId()) return cardClose()
    cardClose()
    try {
      if (c.groupId && typeof c.openGroupChat === 'function') await c.openGroupChat(c.groupId, f)
      else if (!c.groupId && typeof c.openCharacterChat === 'function') await c.openCharacterChat(f)
      else throw 0
    } catch (e) { toast('没能打开这条聊天记录', 'error') }
  }
  async function delChat(f) {
    const c = ctx()
    if (c.groupId) return toast('群聊记录请在酒馆的「管理聊天文件」里删除', 'warning')
    if (f === curChatId() && !(await newChat())) return toast('没能切到新聊天，已取消删除', 'error')
    if (!(await delFile(f))) return toast('删除失败', 'error')
    toast('已删除', 'success'); loadChats()
  }

  // ---------- 5.3 导入聊天：优先用酒馆自带的导入，找不到时直接调接口 ----------
  // 导入后几秒内反复刷新列表，看到新文件就提示
  async function afterImport(before) {
    for (const ms of [1200, 1800, 3000]) {
      await wait(ms)
      if (!isOn(card) || card.dataset.k !== 'rs') return
      await loadChats()
      const n = chats.filter(x => !before.has(x.file)).length
      if (n) return toast(`已导入 ${n} 条聊天记录`, 'success')
    }
  }
  function importChat() {
    const c = ctx(); if (!hasChar(c)) return toast('先打开一个角色的聊天', 'warning')
    const before = new Set(chats.map(x => x.file))
    const st = D.getElementById('chat_import_file')
    if (st) {
      if (impHook) st.removeEventListener('change', impHook)
      impHook = () => { st.removeEventListener('change', impHook); impHook = null; if (st.files && st.files.length) afterImport(before) }
      st.addEventListener('change', impHook)
      st.click()
      return
    }
    if (c.groupId) return toast('群聊请在酒馆的「管理聊天文件」里导入', 'warning')
    impFile.__before = before
    impFile.value = ''
    impFile.click()
  }
  async function importOwn(file, before) {
    const c = ctx(); if (!c || c.groupId || !hasChar(c)) return
    const ch = c.characters[c.characterId]; if (!ch) return
    const ext = String(file.name.split('.').pop() || '').toLowerCase()
    if (ext !== 'jsonl' && ext !== 'json') return toast('只支持 .jsonl 或 .json 聊天文件', 'warning')
    const fd = new W.FormData()
    fd.append('avatar_url', ch.avatar); fd.append('file_type', ext)
    fd.append('user_name', c.name1 || 'User'); fd.append('character_name', ch.name)
    fd.append('avatar', file)
    const h = Object.assign({}, c.getRequestHeaders()); delete h['Content-Type']; delete h['content-type']
    try {
      const r = await fetch('/api/chats/import', { method: 'POST', headers: h, body: fd, cache: 'no-cache' })
      if (!r.ok) throw new Error(r.status)
      afterImport(before || new Set())
    } catch (e) { toast('导入失败，文件格式可能不对', 'error') }
  }

  // ---------- 5.4 新建卡片的点击 ----------
  function onCard(e) {
    if (cfClick(e)) return
    const t = e.target
    if (t.closest('.ts-sw') || t.closest('input')) return
    const b = t.closest('[data-cd]')
    if (b) { if (b.dataset.cd === 'ok') return void rsGo(); return cardClose() }
    const ca = t.closest('[data-ca]')
    if (ca && ca.dataset.ca === 'imp') return importChat()
    const row = t.closest('.cr[data-f]')
    if (!row) return
    const f = row.dataset.f, x = chats.find(y => y.file === f)
    if (ca && ca.dataset.ca === 'del') return cfShow($('[data-cfm]', card), '确认删除该聊天记录？', x ? (x.text.slice(0, 40) + (x.date ? ' · ' + x.date : '')) : f, () => delChat(f))
    enterChat(f)
  }

  // ==================== 6. 最近聊天 ====================
  // ---------- 6.1 读取：所有角色里最近的聊天 ----------
  let recs = [], recTok = 0
  const recKey = x => (x.group ? 'g:' + x.group : x.avatar) + '|' + x.file
  async function fetchRecent() {
    const c = ctx(); if (!c) return []
    let list = []
    try {
      const r = await fetch('/api/chats/recent', { method: 'POST', headers: c.getRequestHeaders(), body: JSON.stringify({ max: 40 }) })
      if (r.ok) {
        let j = await r.json(); if (!Array.isArray(j)) j = Object.values(j || {})
        list = j.filter(x => x && x.file_name).map(x => {
          const d = parseDate(x.last_mes)
          return { file: String(x.file_name).replace(/\.jsonl$/, ''), avatar: x.avatar ? String(x.avatar) : '', group: x.group ? String(x.group) : '', text: plain(x.mes), t: d ? +d : 0, date: d ? fmtDate(d) : '' }
        }).filter(x => x.avatar || x.group)
      }
    } catch (e) {}
    // 旧版本酒馆没有「最近聊天」接口：每个角色只取最新的一条
    if (!list.length) {
      ;(c.characters || []).forEach(ch => { if (ch && ch.chat && +ch.date_last_chat > 0) { const d = new Date(+ch.date_last_chat); list.push({ file: String(ch.chat).replace(/\.jsonl$/, ''), avatar: ch.avatar, group: '', text: '', t: +d, date: fmtDate(d) }) } })
      ;(c.groups || []).forEach(g => { if (g && g.chat_id && +g.date_last_chat > 0) { const d = new Date(+g.date_last_chat); list.push({ file: String(g.chat_id), avatar: '', group: String(g.id), text: '', t: +d, date: fmtDate(d) }) } })
    }
    return list
  }
  async function loadRec() {
    const my = ++recTok
    const list = await fetchRecent()
    if (my !== recTok) return
    recs = list; renderRec()
  }

  // ---------- 6.2 列表：置顶的排前面，最多 10 条 ----------
  function renderRec() {
    const box = side && $('.tsl-rec', side); if (!box) return
    const c = ctx() || {}, s = S()
    const pin = Array.isArray(s.recPin) ? s.recPin : [], hid = (s.recHide && typeof s.recHide === 'object') ? s.recHide : {}
    const ck = curKey(), seen = new Set()
    let list = recs.filter(x => { const k = recKey(x); if (hid[k] || seen.has(k)) return false; seen.add(k); return true })
    list.sort((a, b) => {
      const i = pin.indexOf(recKey(a)), j = pin.indexOf(recKey(b))
      if (i >= 0 || j >= 0) return (i < 0 ? 1e6 : i) - (j < 0 ? 1e6 : j)
      return b.t - a.t
    })
    list = list.slice(0, 10)
    if (!list.length) { box.innerHTML = '<div class="tsl-empty">没有最近的聊天</div>'; return }
    box.innerHTML = list.map(x => {
      const k = recKey(x); let name = '', av = ''
      if (x.group) { const g = (c.groups || []).find(y => String(y.id) === x.group); name = g ? g.name : '群聊' }
      else { const ch = (c.characters || []).find(y => y.avatar === x.avatar); name = ch ? ch.name : x.avatar.replace(/\.\w+$/, ''); av = '/thumbnail?type=avatar&file=' + encodeURIComponent(x.avatar) }
      const on = pin.includes(k)
      return `<div class="rr${k === ck ? ' cur' : ''}" data-rk="${esc(k)}"><span class="av">${av ? `<img alt="" src="${esc(av)}">` : '<i class="fa-solid fa-users"></i>'}</span><div class="tx"><div class="m">${esc(x.text || name)}</div><div class="d">${esc(name)}${x.date ? ' · ' + esc(x.date) : ''}</div></div><button type="button" class="pin${on ? ' on' : ''}" data-ra="pin" title="${on ? '取消置顶' : '置顶'}"><i class="fa-solid fa-thumbtack"></i></button><button type="button" data-ra="hide" title="从列表中移除"><i class="fa-solid fa-trash-can"></i></button></div>`
    }).join('')
  }

  // ---------- 6.3 置顶、移除、打开 ----------
  function recAct(b) {
    const row = b.closest('.rr[data-rk]'); if (!row) return
    const k = row.dataset.rk, s = S()
    if (b.dataset.ra === 'pin') {
      const pin = Array.isArray(s.recPin) ? s.recPin.slice() : [], i = pin.indexOf(k)
      if (i >= 0) pin.splice(i, 1); else pin.unshift(k)
      s.recPin = pin; save(); renderRec(); return
    }
    s.recHide = Object.assign({}, s.recHide, { [k]: 1 }); save(); renderRec()
    toast('已从列表中移除，聊天记录还在')
  }
  async function openRecent(k) {
    const x = recs.find(y => recKey(y) === k); if (!x) return
    openLeft(false)
    if (k === curKey()) return
    const c = ctx()
    try {
      if (x.group) {
        if (typeof c.openGroupChat !== 'function') throw 0
        await c.openGroupChat(x.group, x.file)
      } else {
        const i = (c.characters || []).findIndex(ch => ch.avatar === x.avatar); if (i < 0) throw 0
        if (c.groupId || String(c.characterId) !== String(i)) {
          await c.selectCharacterById(i)
          for (let w = 0; w < 50; w++) { const n = ctx(); if (!n.groupId && String(n.characterId) === String(i) && curChatId()) break; await wait(100) }
        }
        if (curChatId() !== x.file) await ctx().openCharacterChat(x.file)
      }
    } catch (e) { toast('没能打开这条聊天', 'error') }
  }

  // ==================== 7. 音乐播放器和歌词 ====================
  // ---------- 7.1 常量 ----------
  // 网易云公开接口：一个不通就换下一个
  const MET = ['https://api.qijieya.cn/meting/', 'https://api.i-meto.com/meting/api', 'https://api.injahow.cn/meting/', 'https://api.amarea.cn/meting/', 'https://api.moeyao.cn/meting/']
  const MODES = { seq: ['fa-repeat', '顺序播放'], rand: ['fa-shuffle', '随机播放'], one: ['fa-repeat', '单曲循环'] }
  const MODE_ORDER = ['seq', 'rand', 'one']
  const ARM_SVG = '<svg class="arm" viewBox="0 0 60 140" aria-hidden="true"><defs><linearGradient id="tslArmG" x1="0" x2="1"><stop offset="0" stop-color="#f4f5f7"/><stop offset=".5" stop-color="#b9bcc2"/><stop offset="1" stop-color="#e6e7ea"/></linearGradient></defs><rect x="40" y="0" width="13" height="9" rx="2" fill="url(#tslArmG)"/><circle cx="46" cy="14" r="9" fill="url(#tslArmG)"/><circle cx="46" cy="14" r="3.5" fill="#6b6f76"/><path d="M46 14 L31 104 L23 118" fill="none" stroke="url(#tslArmG)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><rect x="16" y="114" width="12" height="16" rx="2" transform="rotate(28 22 122)" fill="url(#tslArmG)"/></svg>'
  const PEN_BTN = '<div class="rf"><button type="button" class="pen" data-mu="pen" title="编辑收藏"><i class="fa-solid fa-pen"></i></button></div>'
  const fmt = s => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') }
  // 40 秒以内当成试听版
  const isShort = d => isFinite(d) && d > 0 && d <= 40

  // ---------- 7.2 状态 ----------
  let cur = null, srcs = [], srcI = 0, checking = false, trialSrc = null, results = [], drag = null, crop = null, seek = null
  let sT = 0, sTok = 0, probeTok = 0, rcT = 0
  let lrcEl = null, lrc = null, lrcFor = '', lrcI = null, lrcTok = 0
  const lrcCache = new Map()
  const mem = { edit: false, sm: 'ne' }                   // sm：搜索框搜网易云（ne）还是搜收藏（fav）
  const rc = { mode: 'fav', open: false, busy: false }     // 小票：fav 收藏 / ne 网易云结果 / cv 换封面
  const pts = new Map()
  const audio = new W.Audio(); audio.preload = 'none'; audio.volume = .8
  const md = () => { const s = S(); if (!Array.isArray(s.fav)) s.fav = []; if (!MODES[s.mode]) s.mode = 'seq'; if (!s.trial || typeof s.trial !== 'object') s.trial = {}; return s }
  const same = (a, b) => !!a && !!b && a.src === b.src && (a.src === 'url' ? a.url === b.url : String(a.id) === String(b.id))
  const tKey = s => s && s.src === 'ne' ? String(s.id) : ''
  const trialOf = s => { const k = tKey(s); return !!k && md().trial[k] === true }
  const play = () => { const p = audio.play(); if (p && p.catch) p.catch(() => {}) }
  const qv = () => ((side && $('[data-sq]', side) || {}).value || '').trim()
  const lfs = () => Math.min(26, Math.max(10, Math.round(+md().lrcFs || 14)))
  const dur = () => isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0

  // ---------- 7.3 界面：唱片、控制栏、歌曲小票 ----------
  function musicHtml() {
    return `<div class="tsl-player">
      <div class="tsl-stage"><div class="disc"><div class="vinyl"><i class="spk"></i></div></div><div class="cover"><i class="fa-solid fa-music"></i></div>${ARM_SVG}</div>
      <div class="tsl-box">
        <div class="lrw"><button type="button" class="lz" data-mu="lrc-" title="歌词字号变小"><i class="fa-solid fa-minus"></i></button><button type="button" class="lt" data-mu="lrc" title="歌词"><b>词</b></button><button type="button" class="lz" data-mu="lrc+" title="歌词字号变大"><i class="fa-solid fa-plus"></i></button></div>
        <div class="meta"><b class="tt"></b><span class="ar"></span></div>
        <div class="prog" data-mu="seek"><i></i></div><div class="tm"><span class="a">0:00</span><span class="b">0:00</span></div>
        <div class="ctl"><button type="button" data-mu="mode"></button><button type="button" data-mu="prev" title="上一首"><i class="fa-solid fa-backward-step"></i></button><button type="button" class="pp" data-mu="play"></button><button type="button" data-mu="next" title="下一首"><i class="fa-solid fa-forward-step"></i></button><button type="button" class="gear" data-mu="gear" title="换封面"><i class="fa-solid fa-gear"></i></button></div>
        <div class="sq"><button type="button" class="sm" data-mu="sm"></button><input type="search" class="tsl-sq" data-sq autocomplete="off"></div>
      </div>
      <div class="tsl-rcpt"><div class="in"><div class="paper"></div></div></div>
    </div>`
  }
  function renderNow() {
    const pl = side && $('.tsl-player', side); if (!pl) return
    const d = md(), s = cur || d.last
    $('.tt', pl).textContent = s ? s.title : '还没有在放'
    $('.ar', pl).textContent = s ? (s.artist || '') : '搜一首歌，或从收藏里选'
    const img = d.cover || (s && s.cover) || ''
    const bg = img ? `url("${String(img).replace(/"/g, '%22')}")` : ''
    const cv = $('.cover', pl)
    if (cv.dataset.k !== bg) { cv.dataset.k = bg; cv.style.backgroundImage = bg; cv.classList.toggle('has', !!img) }
    const on = !!cur && !audio.paused
    pl.classList.toggle('playing', on)
    $('[data-mu="play"]', pl).innerHTML = `<i class="fa-solid ${on ? 'fa-pause' : 'fa-play'}"></i>`
    const m = MODES[d.mode], mb = $('[data-mu="mode"]', pl)
    mb.innerHTML = `<i class="fa-solid ${m[0]}"></i>${d.mode === 'one' ? '<sup>1</sup>' : ''}`; mb.title = m[1]
    const lt = $('[data-mu="lrc"]', pl); if (lt) { lt.classList.toggle('on', !!d.lrcOn); lt.title = d.lrcOn ? '关闭歌词' : '显示歌词' }
    onTime()
  }
  function renderSm() {
    const b = side && $('[data-mu="sm"]', side), q = side && $('[data-sq]', side); if (!b || !q) return
    const ne = mem.sm === 'ne'
    b.innerHTML = `<i class="fa-solid ${ne ? 'fa-magnifying-glass' : 'fa-heart'}"></i>`
    b.title = ne ? '现在搜网易云，点一下改成搜收藏' : '现在搜收藏，点一下改成搜网易云'
    q.placeholder = ne ? '搜网易云，或粘贴网易云 / mp3 链接' : '在收藏里搜'
  }
  function onTime() {
    paintLrc(false)
    if (seek) return   // 拖动进度时不跟着播放位置跳
    const pl = side && $('.tsl-player', side); if (!pl) return
    const d = dur()
    $('.prog i', pl).style.width = (d ? audio.currentTime / d * 100 : 0) + '%'
    $('.tm .a', pl).textContent = fmt(audio.currentTime)
    $('.tm .b', pl).textContent = fmt(d)
  }
  const songRow = (s, attr, tail, grip) => `<div class="tsl-song${cur && same(cur, s) ? ' on' : ''}" ${attr}>${grip ? '<i class="g fa-solid fa-grip-lines" data-grip="1"></i>' : ''}<div class="tx"><div class="nm">${esc(s.title)}</div><div class="ar">${esc(s.artist || '')}</div></div>${trialOf(s) ? '<span class="try">试听</span>' : ''}${tail}</div>`
  function resHtml() {
    if (!results.length) return '<div class="tsl-empty">没搜到。换个关键词试试，或者接口暂时不可用</div>'
    const f = md().fav
    return results.map((s, i) => { const inF = f.some(x => same(x, s)); return songRow(s, `data-ri="${i}"`, `<button type="button" class="add" data-add="${i}" title="${inF ? '已收藏' : '收藏'}"><i class="fa-solid ${inF ? 'fa-check' : 'fa-plus'}"></i></button>`) }).join('')
  }

  // ---------- 7.4 拖动进度 ----------
  function seekFrac(e) { const r = seek.el.getBoundingClientRect(); return r.width ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0 }
  function seekPaint() {
    const pl = side && $('.tsl-player', side); if (!pl || !seek) return
    $('.prog i', pl).style.width = seek.f * 100 + '%'
    $('.tm .a', pl).textContent = fmt(seek.f * dur())
  }

  // ---------- 7.5 歌词：顶端三行，中间是当前这句 ----------
  function parseLrc(text) {
    const out = []
    String(text || '').split(/\r?\n/).forEach(line => {
      const tags = [...line.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)]
      if (!tags.length) return
      const s = line.replace(/\[[^\]]*\]/g, '').trim(); if (!s) return
      tags.forEach(m => out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')), s }))
    })
    return out.sort((a, b) => a.t - b.t)
  }
  async function getLrc(id) {
    if (lrcCache.has(id)) return lrcCache.get(id)
    for (const a of MET) {
      try {
        const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 8000)
        let txt = ''
        try { const r = await fetch(a + '?server=netease&type=lrc&id=' + encodeURIComponent(id), { signal: ac.signal }); if (!r.ok) continue; txt = await r.text() } finally { clearTimeout(tm) }
        if (/^\s*[{[]/.test(txt)) { try { const j = JSON.parse(txt); txt = (j && (j.lyric || j.lrc || (j.data && j.data.lyric))) || '' } catch (e) {} }
        const l = parseLrc(txt)
        if (l.length) { lrcCache.set(id, l); return l }
      } catch (e) {}
    }
    lrcCache.set(id, [])
    return []
  }
  async function loadLrc() {
    if (!md().lrcOn || !cur) return paintLrc(true)
    if (cur.src !== 'ne') { lrcFor = ''; lrc = []; return paintLrc(true) }
    const k = tKey(cur)
    if (lrcFor === k) return paintLrc(true)
    lrcFor = k; lrc = null; paintLrc(true)
    const my = ++lrcTok
    const l = await getLrc(k)
    if (my !== lrcTok) return
    lrc = l; paintLrc(true)
  }
  function paintLrc(force) {
    if (!lrcEl) return
    const on = !!md().lrcOn && !!cur
    lrcEl.classList.toggle('on', on)
    if (!on) return
    let a = '', b = '', c = '', key
    if (lrc === null) { b = '歌词加载中…'; key = 'L' }
    else if (!lrc.length) { b = cur.src === 'ne' ? '暂无歌词' : '链接歌曲没有歌词'; key = 'N' }
    else {
      const t = audio.currentTime + .25
      let i = -1
      for (let k = 0; k < lrc.length && lrc[k].t <= t; k++) i = k
      if (i < 0) { b = cur.title; c = lrc[0].s }
      else { a = i > 0 ? lrc[i - 1].s : ''; b = lrc[i].s; c = lrc[i + 1] ? lrc[i + 1].s : '' }
      key = i
    }
    if (!force && key === lrcI) return
    lrcI = key
    const ls = lrcEl.children
    ls[0].textContent = a; ls[1].textContent = b; ls[2].textContent = c
    lrcEl.classList.remove('mv'); void lrcEl.offsetWidth; lrcEl.classList.add('mv')
  }
  function lrcToggle() {
    const d = md(); d.lrcOn = !d.lrcOn; save()
    renderNow(); loadLrc()
    if (d.lrcOn && !cur) toast('播放一首歌后显示歌词')
  }
  function lrcSize(dir) {
    const d = md(); d.lrcFs = Math.min(26, Math.max(10, lfs() + dir)); save()
    if (lrcEl) lrcEl.style.setProperty('--tsl-lfs', lfs() + 'px')
    if (!d.lrcOn) toast('歌词字号 ' + lfs() + 'px，点「词」显示歌词')
  }

  // ---------- 7.6 歌曲小票：平时露出一截，点开显示内容 ----------
  function rcSize() {
    const r = side && $('.tsl-rcpt', side); if (!r) return
    const inn = $('.in', r); clearTimeout(rcT)
    if (rc.open) {
      inn.style.maxHeight = inn.scrollHeight + 'px'
      rcT = setTimeout(() => { if (rc.open) inn.style.maxHeight = 'none' }, 360)
    } else if (inn.style.maxHeight) {
      if (inn.style.maxHeight === 'none') { inn.style.maxHeight = inn.scrollHeight + 'px'; void inn.offsetHeight }
      inn.style.maxHeight = ''
    }
  }
  function rcPaint(title, count, body, cls) {
    const r = side && $('.tsl-rcpt', side); if (!r) return
    const paper = $('.paper', r)
    paper.className = 'paper' + (cls ? ' ' + cls : '')
    paper.innerHTML = `<div class="rh" data-rh><span class="n">${title}</span><span class="c">${count}</span><i class="fa-solid fa-chevron-down ch"></i></div><div class="rb">${body}</div>`
    r.classList.toggle('open', rc.open)
    rcSize()
  }
  // 编辑模式下正在修改的那一行：歌名、歌手两个输入框
  const edRow = (s, i) => `<div class="tsl-sed" data-sed="${i}"><input type="text" data-sedt maxlength="80" placeholder="歌名" value="${esc(s.title)}" autocomplete="off"><input type="text" data-seda maxlength="80" placeholder="歌手" value="${esc(s.artist || '')}" autocomplete="off"><div class="row"><button type="button" data-se="no">取消</button><button type="button" class="pri" data-se="ok">保存</button></div></div>`
  function rcRender() {
    if (rc.mode === 'cv') return
    if (rc.mode === 'ne') return rcPaint('网易云', rc.busy ? '' : results.length, rc.busy ? '<div class="tsl-empty">搜索中…</div>' : resHtml())
    const f = md().fav, q = mem.sm === 'fav' ? qv().toLowerCase() : ''
    const idx = f.map((_, i) => i).filter(i => !q || (f[i].title + ' ' + (f[i].artist || '')).toLowerCase().includes(q))
    const del = i => `<button type="button" class="del" data-del="${i}" title="删除"><i class="fa-solid fa-xmark"></i></button>`
    const list = idx.length
      ? `<div data-list>${idx.map(i => mem.edit && i === mem.ed ? edRow(f[i], i) : songRow(f[i], `data-fi="${i}"`, del(i), true)).join('')}</div>`
      : `<div class="tsl-empty">${f.length ? '收藏里没有符合的歌' : '还没有收藏。搜歌后点 + 加进来'}</div>`
    const cls = [mem.edit ? 'edit' : '', q ? 'flt' : ''].filter(Boolean).join(' ')
    rcPaint('收藏', q ? idx.length + ' / ' + f.length : f.length, list + PEN_BTN, cls)
  }
  // 正在改歌名时不刷新列表，免得输入到一半的内容丢掉
  const paintTrial = () => { if (!drag && !(mem.ed >= 0)) rcRender() }
  function rcScroll() { setTimeout(() => { const r = side && $('.tsl-rcpt', side); if (r) try { r.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) } catch (e) {} }, 360) }
  function rcToggle(v) {
    rc.open = v === undefined ? !rc.open : !!v
    const r = side && $('.tsl-rcpt', side); if (r) r.classList.toggle('open', rc.open)
    rcSize(); if (rc.open) rcScroll()
  }

  // ---------- 7.7 网易云搜索；搜索框：放大镜搜网易云，爱心在收藏里搜 ----------
  async function getJ(u) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 8000)
    try { const r = await fetch(u, { signal: ac.signal }); if (!r.ok) throw new Error(r.status); return await r.json() } finally { clearTimeout(t) }
  }
  async function met(type, id) {
    for (const a of MET) {
      try {
        const j = await getJ(a + '?server=netease&type=' + type + '&id=' + encodeURIComponent(id))
        const arr = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : null)
        if (arr && arr.length) return arr
      } catch (e) {}
    }
    return []
  }
  function fromMet(x) {
    const u = String(x.url || ''), m = u.match(/[?&]id=(\d+)/) || String(x.id || '').match(/^(\d+)$/)
    if (!m) return null
    return { src: 'ne', id: m[1], title: String(x.title || x.name || '未知歌曲'), artist: String(x.author || x.artist || ''), cover: String(x.pic || x.cover || ''), url: u }
  }
  async function searchSong(q) {
    q = q.trim(); const my = ++sTok; probeTok++
    if (!q) { results = []; rc.busy = false; if (rc.mode === 'ne') { rc.mode = 'fav'; rc.open = false; rcRender() } return }
    if (rc.mode === 'cv') { crop = null; pts.clear() }
    rc.mode = 'ne'; rc.busy = true; rc.open = true; rcRender()
    let list = []
    const ne = /^\d{5,}$/.test(q) ? [0, q] : (/163\.com/.test(q) ? q.match(/[?&]id=(\d+)|\/song\/(\d+)/) : null)
    if (/^https?:\/\/\S+\.(mp3|m4a|flac|ogg|wav|aac)(\?\S*)?$/i.test(q)) {
      let name = q.split('?')[0].split('/').pop(); try { name = decodeURIComponent(name) } catch (e) {}
      list = [{ src: 'url', url: q, title: name.replace(/\.\w+$/, '') || '链接歌曲', artist: '链接', cover: '' }]
    } else if (ne) {
      const id = ne[1] || ne[2]
      const s = (await met('song', id)).map(fromMet).filter(Boolean)[0]
      list = [s || { src: 'ne', id, title: '网易云 ' + id, artist: '', cover: '', url: '' }]
    } else {
      list = (await met('search', q)).map(fromMet).filter(Boolean).slice(0, 20)
    }
    if (my !== sTok) return
    results = list; rc.busy = false
    if (rc.mode === 'ne') { rcRender(); rcScroll() }
    probeAll(list, probeTok)
  }
  function onQuery(now) {
    if (mem.sm === 'fav') { if (rc.mode !== 'cv') { rc.mode = 'fav'; if (qv()) rc.open = true; rcRender() } return }
    clearTimeout(sT)
    if (now) searchSong(qv()); else sT = setTimeout(() => searchSong(qv()), 600)
  }
  function switchSm() {
    mem.sm = mem.sm === 'ne' ? 'fav' : 'ne'
    const q = $('[data-sq]', side); if (q) q.value = ''
    results = []; sTok++; probeTok++; rc.busy = false; clearTimeout(sT)
    if (rc.mode !== 'cv') { rc.mode = 'fav'; rcRender() }
    renderSm()
  }

  // ---------- 7.8 后台检测是不是只能试听（每次 3 首） ----------
  function probeOne(u) {
    return new Promise(res => {
      const a = new W.Audio(); a.preload = 'metadata'; a.muted = true
      let done = false
      const fin = v => { if (done) return; done = true; clearTimeout(t); try { a.removeAttribute('src'); a.load() } catch (e) {} res(v) }
      const t = setTimeout(() => fin(null), 8000)
      a.addEventListener('loadedmetadata', () => fin(a.duration))
      a.addEventListener('error', () => fin(null))
      a.src = u
    })
  }
  async function probeSong(s, tok) {
    const k = tKey(s); if (!k) return
    const tr = md().trial; if (k in tr) return
    let short = false
    for (const u of sources(s)) {
      if (tok !== probeTok) return
      const d = await probeOne(u)
      if (d == null) continue
      if (!isShort(d)) { tr[k] = false; save(); return }
      short = true
    }
    if (short) {
      if (Object.keys(tr).length > 800) md().trial = {}
      md().trial[k] = true; save(); paintTrial()
    }
  }
  async function probeAll(list, tok) {
    const q = list.filter(s => tKey(s) && !(tKey(s) in md().trial))
    const worker = async () => { while (q.length && tok === probeTok) await probeSong(q.shift(), tok) }
    await Promise.all([worker(), worker(), worker()])
  }

  // ---------- 7.9 播放：先试公开接口，官方外链兜底；40 秒以内当成试听版，换下一个 ----------
  function sources(s) {
    if (s.src === 'url') return [s.url]
    const out = [], add = u => { if (u && !out.includes(u)) out.push(u) }
    add(s.url)
    MET.forEach(a => add(a + '?server=netease&type=url&id=' + s.id))
    add('https://music.163.com/song/media/outer/url?id=' + s.id + '.mp3')
    return out
  }
  function loadSrc() {
    if (srcI >= srcs.length) {
      if (trialSrc) {
        const u = trialSrc; trialSrc = null; checking = false
        const k = tKey(cur); if (k) { md().trial[k] = true; save(); paintTrial() }
        toast('这首歌只能试听', 'warning')
        audio.src = u; play(); return
      }
      checking = false
      toast('这首歌暂时放不了，可能是接口不可用', 'warning'); audio.removeAttribute('src'); renderNow(); return
    }
    checking = !!cur && cur.src === 'ne'
    audio.src = srcs[srcI]; play()
  }
  function onMeta() {
    onTime()
    if (!checking || !cur) return
    checking = false
    if (isShort(audio.duration)) { if (!trialSrc) trialSrc = srcs[srcI]; srcI++; return loadSrc() }
    const k = tKey(cur); if (k && md().trial[k] !== false) { md().trial[k] = false; save(); paintTrial() }
  }
  function onErr() { if (!cur || !audio.getAttribute('src')) return; srcI++; loadSrc() }
  function playSong(s) {
    if (!s) return
    cur = s
    const d = md(); d.last = s; save()
    srcs = sources(s); srcI = 0; trialSrc = null
    lrcFor = ''; lrcI = null
    loadSrc(); renderNow(); paintTrial(); setMeta(); loadLrc()
  }
  function toggle() {
    if (!cur) { const d = md(), s = d.last || d.fav[0]; if (s) playSong(s); else toast('先搜一首歌，或从收藏里选'); return }
    if (audio.paused) play(); else audio.pause()
  }
  function step(dir) {
    const f = md().fav
    if (!f.length) { if (cur) { audio.currentTime = 0; play() } return }
    const ci = cur ? f.findIndex(x => same(x, cur)) : -1
    let i
    if (md().mode === 'rand' && f.length > 1) { do { i = Math.floor(Math.random() * f.length) } while (i === ci) }
    else i = ci < 0 ? (dir > 0 ? 0 : f.length - 1) : (ci + dir + f.length) % f.length
    playSong(f[i])
  }
  function cycleMode() {
    const d = md(); d.mode = MODE_ORDER[(MODE_ORDER.indexOf(d.mode) + 1) % MODE_ORDER.length]; save()
    toast(MODES[d.mode][1]); renderNow()
  }
  function onEnd() { if (md().mode === 'one') { audio.currentTime = 0; play(); return } step(1) }
  const onState = () => { renderNow(); setMeta() }
  // 手机锁屏界面上的暂停和切歌
  function setMeta() {
    try {
      const ms = W.navigator.mediaSession; if (!ms || !cur) return
      const art = md().cover || cur.cover
      ms.metadata = new W.MediaMetadata({ title: cur.title, artist: cur.artist || '', artwork: art ? [{ src: art, sizes: '512x512' }] : [] })
      ms.setActionHandler('play', () => play())
      ms.setActionHandler('pause', () => audio.pause())
      ms.setActionHandler('previoustrack', () => step(-1))
      ms.setActionHandler('nexttrack', () => step(1))
    } catch (e) {}
  }

  // ---------- 7.10 收藏：添加、删除、改歌名和歌手 ----------
  function addFav(s) {
    if (!s) return
    const d = md()
    if (d.fav.some(x => same(x, s))) return toast('已经在收藏里了')
    d.fav.unshift(Object.assign({}, s)); save()
    rcRender(); toast('已收藏', 'success')
  }
  function delFav(i) { mem.ed = -1; md().fav.splice(i, 1); save(); rcRender() }
  function favEditOpen(i) {
    if (!md().fav[i]) return
    mem.ed = i; rcRender()
    setTimeout(() => { const inp = side && $('[data-sed] [data-sedt]', side); if (inp) try { inp.focus(); inp.select() } catch (e) {} }, 50)
  }
  function favEditClose() { mem.ed = -1; rcRender() }
  function favEditSave() {
    const box = side && $('[data-sed]', side); if (!box) return
    const d = md(), s = d.fav[+box.dataset.sed]; if (!s) return favEditClose()
    const title = (($('[data-sedt]', box) || {}).value || '').trim()
    const artist = (($('[data-seda]', box) || {}).value || '').trim()
    if (!title) return toast('歌名不能为空', 'warning')
    // 正在播放或上次播放的是这首歌：控制栏和锁屏信息一起改
    if (cur && same(cur, s)) { cur.title = title; cur.artist = artist }
    if (d.last && same(d.last, s)) { d.last.title = title; d.last.artist = artist }
    s.title = title; s.artist = artist
    save(); mem.ed = -1; rcRender(); renderNow(); setMeta()
    toast('已修改', 'success')
  }

  // ---------- 7.11 换封面：在小票里展开，上传后双指缩放、单指拖动来裁剪 ----------
  function cvPaint(html) {
    const r = side && $('.tsl-rcpt', side); if (!r) return
    const paper = $('.paper', r)
    paper.className = 'paper'; paper.innerHTML = `<div class="cv">${html}</div>`
    r.classList.add('open'); rcSize()
  }
  function cvOpen() {
    if (rc.mode === 'cv') return cvClose()
    rc.mode = 'cv'; rc.open = true; crop = null; pts.clear()
    cvPaint(`<div class="row"><button type="button" class="pri" data-cv="up"><i class="fa-solid fa-upload"></i>上传图片</button><button type="button" data-cv="reset">恢复默认</button></div>
      <div class="row"><input type="text" data-cv-url placeholder="或者填图片链接"><button type="button" class="sm" data-cv="url">使用</button></div>
      <input type="file" accept="image/*" data-cv-file hidden>`)
    rcScroll()
  }
  function cvClose() {
    if (rc.mode !== 'cv') return
    crop = null; pts.clear()
    rc.mode = 'fav'; rc.open = false; rcRender()
  }
  function startCrop(src) {
    cvPaint(`<div class="crop"><img alt="" draggable="false"></div><div class="hint">双指缩放，单指拖动</div>
      <div class="row"><button type="button" data-cv="cancel">取消</button><button type="button" class="pri" data-cv="ok">确定</button></div>`)
    const box = $('.paper .crop', side), img = $('img', box)
    crop = null; pts.clear()
    img.onload = () => {
      const V = box.clientWidth || 200, w = img.naturalWidth, h = img.naturalHeight, base = Math.max(V / w, V / h)
      crop = { img, box, V, w, h, base, z: 1, x: (V - w * base) / 2, y: (V - h * base) / 2, g: null }
      cropDraw(); rcSize()
    }
    img.src = src
  }

  function cropDraw() {
    const c = crop; if (!c) return
    const s = c.base * c.z
    c.x = Math.min(0, Math.max(c.V - c.w * s, c.x)); c.y = Math.min(0, Math.max(c.V - c.h * s, c.y))
    c.img.style.width = c.w * s + 'px'; c.img.style.height = c.h * s + 'px'
    c.img.style.transform = `translate(${c.x}px,${c.y}px)`
  }
  function zoomAt(mx, my, z) {
    const c = crop
    const s0 = c.base * c.z, ix = (mx - c.x) / s0, iy = (my - c.y) / s0
    c.z = Math.min(5, Math.max(1, z)); const s1 = c.base * c.z
    c.x = mx - ix * s1; c.y = my - iy * s1
  }
  function gestureStart() {
    const c = crop; if (!c) return
    const p = [...pts.values()]
    if (p.length >= 2) {
      const r = c.box.getBoundingClientRect()
      c.g = { pinch: true, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1, z: c.z, x: c.x, y: c.y, mx: (p[0].x + p[1].x) / 2 - r.left, my: (p[0].y + p[1].y) / 2 - r.top }
    } else if (p.length === 1) c.g = { pinch: false, sx: p[0].x, sy: p[0].y, ox: c.x, oy: c.y }
    else c.g = null
  }
  function cvAct(a) {
    const d = md(), paper = $('.paper', side)
    if (a === 'up') return void $('[data-cv-file]', paper).click()
    if (a === 'cancel') return cvClose()
    if (a === 'reset') { delete d.cover; save(); cvClose(); renderNow(); setMeta(); return toast('已恢复默认封面') }
    if (a === 'url') {
      const u = (($('[data-cv-url]', paper) || {}).value || '').trim()
      if (!/^https?:\/\//i.test(u)) return toast('请填 http 开头的图片链接', 'warning')
      d.cover = u; save(); cvClose(); renderNow(); setMeta(); return
    }
    if (a === 'ok' && crop) {
      try {
        const c = crop, s = c.base * c.z, cv = D.createElement('canvas'); cv.width = cv.height = 512
        cv.getContext('2d').drawImage(c.img, -c.x / s, -c.y / s, c.V / s, c.V / s, 0, 0, 512, 512)
        d.cover = cv.toDataURL('image/jpeg', .86); save()
        cvClose(); renderNow(); setMeta(); toast('封面已更新', 'success')
      } catch (e) { toast('裁剪失败，换一张图试试', 'error') }
    }
  }

// ---------- 7.12 事件：点击、输入、拖动 ----------
  function musicClick(e) {
    const t = e.target
    if (t.closest('input')) return
    // 改歌名和歌手：保存 / 取消
    const se = t.closest('[data-se]'); if (se) { if (se.dataset.se === 'ok') favEditSave(); else favEditClose(); return }
    if (t.closest('[data-sed]')) return
    const mu = t.closest('[data-mu]')
    if (mu) {
      const a = mu.dataset.mu
      if (a === 'play') toggle()
      else if (a === 'prev') step(-1)
      else if (a === 'next') step(1)
      else if (a === 'mode') cycleMode()
      else if (a === 'gear') cvOpen()
      else if (a === 'sm') switchSm()
      else if (a === 'lrc') lrcToggle()
      else if (a === 'lrc-') lrcSize(-1)
      else if (a === 'lrc+') lrcSize(1)
      else if (a === 'pen') { mem.edit = !mem.edit; mem.ed = -1; rcRender() }
      return   // 进度条的点击和拖动在 onDown / onUp 里处理
    }
    if (t.closest('[data-rh]')) return rcToggle()
    const cv = t.closest('[data-cv]'); if (cv) return cvAct(cv.dataset.cv)
    const add = t.closest('[data-add]'); if (add) return addFav(results[+add.dataset.add])
    const del = t.closest('[data-del]'); if (del) return delFav(+del.dataset.del)
    if (t.closest('[data-grip]')) return
    const ri = t.closest('[data-ri]'); if (ri) return playSong(results[+ri.dataset.ri])
    const fi = t.closest('[data-fi]')
    if (fi) {
      // 编辑模式下点歌名：改歌名和歌手；平时点歌名：播放
      if (mem.edit && t.closest('.tx')) return favEditOpen(+fi.dataset.fi)
      return playSong(md().fav[+fi.dataset.fi])
    }
  }
  function onMuInput(e) { if (e.target.matches('[data-sq]')) onQuery(false) }
  function onMuChange(e) {
    const t = e.target
    if (t.matches('[data-cv-file]') && t.files && t.files[0]) { const r = new FileReader(); r.onload = () => startCrop(r.result); r.readAsDataURL(t.files[0]) }
  }
  function onMuKey(e) {
    if (!e.target.matches('input')) return
    e.stopPropagation()   // 别触发酒馆的全局快捷键
    // 改歌名和歌手：回车保存，Esc 取消
    if (e.target.closest('[data-sed]')) {
      if (e.key === 'Escape') favEditClose()
      else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); favEditSave() }
      return
    }
    if (e.key === 'Enter' && !e.isComposing && e.target.matches('[data-sq]')) onQuery(true)
  }
  // 进度条：按住拖动；裁剪框：双指缩放、单指拖动；收藏编辑时按住三道杠排序
  function onDown(e) {
    const pr = e.target.closest('[data-mu="seek"]')
    if (pr) {
      if (!cur || !dur()) return
      e.preventDefault()
      seek = { el: pr, id: e.pointerId, f: 0 }
      try { pr.setPointerCapture(e.pointerId) } catch (er) {}
      pr.classList.add('drag')
      seek.f = seekFrac(e); seekPaint(); return
    }
    const cr = e.target.closest('.crop')
    if (cr && crop) {
      e.preventDefault()
      try { cr.setPointerCapture(e.pointerId) } catch (er) {}
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); gestureStart(); return
    }
    const g = e.target.closest('[data-grip]'); if (!g || !mem.edit || e.target.closest('.paper.flt')) return
    const it = g.closest('.tsl-song'); if (!it) return
    e.preventDefault()
    drag = { it, list: it.parentElement }; it.classList.add('drag')
    try { g.setPointerCapture(e.pointerId) } catch (er) {}
  }
  function onMove(e) {
    if (seek && e.pointerId === seek.id) { e.preventDefault(); seek.f = seekFrac(e); seekPaint(); return }
    if (crop && pts.has(e.pointerId)) {
      e.preventDefault()
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const c = crop, g = c.g; if (!g) return
      const p = [...pts.values()]
      if (g.pinch && p.length >= 2) {
        const r = c.box.getBoundingClientRect()
        const dd = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y)
        const mx = (p[0].x + p[1].x) / 2 - r.left, my = (p[0].y + p[1].y) / 2 - r.top
        const s0 = c.base * g.z, ix = (g.mx - g.x) / s0, iy = (g.my - g.y) / s0
        c.z = Math.min(5, Math.max(1, g.z * dd / g.d)); const s1 = c.base * c.z
        c.x = mx - ix * s1; c.y = my - iy * s1
      } else if (!g.pinch) { c.x = g.ox + e.clientX - g.sx; c.y = g.oy + e.clientY - g.sy }
      cropDraw(); return
    }
    if (!drag) return
    e.preventDefault()
    for (const o of drag.list.querySelectorAll('.tsl-song')) {
      if (o === drag.it) continue
      const r = o.getBoundingClientRect()
      if (e.clientY > r.top && e.clientY < r.bottom) { drag.list.insertBefore(drag.it, e.clientY < r.top + r.height / 2 ? o : o.nextSibling); break }
    }
  }
  function onUp(e) {
    if (seek && e.pointerId === seek.id) {
      const f = seek.f, el = seek.el
      el.classList.remove('drag'); seek = null
      const d = dur(); if (d) audio.currentTime = f * d
      onTime(); return
    }
    if (crop && pts.has(e.pointerId)) { pts.delete(e.pointerId); gestureStart(); return }
    if (!drag) return
    const { it, list } = drag; drag = null; it.classList.remove('drag')
    const f = md().fav, ord = [...list.querySelectorAll('.tsl-song')].map(x => f[+x.dataset.fi]).filter(Boolean)
    // 排序会改变每首歌的位置：正在改的那一行先收起
    if (ord.length === f.length) { md().fav = ord; mem.ed = -1; save() }
    rcRender()
  }
  // 电脑上用滚轮缩放
  function onWheel(e) {
    const cr = e.target.closest('.crop'); if (!cr || !crop) return
    e.preventDefault()
    const r = cr.getBoundingClientRect()
    zoomAt(e.clientX - r.left, e.clientY - r.top, crop.z * Math.exp(-e.deltaY * 0.0015)); cropDraw()
  }

  // ---------- 7.13 和框架对接：显示、收起、绑定、卸下 ----------
  const AU = [['play', onState], ['pause', onState], ['ended', onEnd], ['error', onErr], ['timeupdate', onTime], ['loadedmetadata', onMeta]]
  function musicShow() { renderNow(); renderSm(); rcRender() }
  function musicHide() { if (rc.mode === 'cv') cvClose() }
  function musicBind() {
    lrcEl = D.createElement('div'); lrcEl.id = 'tsl-lrc'; lrcEl.setAttribute('aria-hidden', 'true')
    lrcEl.innerHTML = '<div class="l e"></div><div class="l c"></div><div class="l e"></div>'
    lrcEl.style.setProperty('--tsl-lfs', lfs() + 'px')
    D.body.appendChild(lrcEl)
    side.addEventListener('input', onMuInput)
    side.addEventListener('change', onMuChange)
    side.addEventListener('keydown', onMuKey)
    side.addEventListener('pointerdown', onDown)
    side.addEventListener('pointermove', onMove, { passive: false })
    side.addEventListener('pointerup', onUp)
    side.addEventListener('pointercancel', onUp)
    side.addEventListener('wheel', onWheel, { passive: false })
    AU.forEach(([k, f]) => audio.addEventListener(k, f))
  }
  function musicDestroy() {
    clearTimeout(sT); clearTimeout(rcT); probeTok++; sTok++; lrcTok++
    AU.forEach(([k, f]) => audio.removeEventListener(k, f))
    try { audio.pause(); audio.removeAttribute('src'); audio.load() } catch (e) {}
    if (lrcEl) { lrcEl.remove(); lrcEl = null }
    crop = null; pts.clear(); drag = null; seek = null
  }

  // ==================== 8. 羁绊小票机 ====================
  // ---------- 8.1 常量和图标 ----------
  const BK = ['date', 'kiss', 'sex']
  const LIPS_D = 'M2 12c2.5-3.5 5-5 7-5 1.2 0 2.2.6 3 1.4.8-.8 1.8-1.4 3-1.4 2 0 4.5 1.5 7 5-2.5 3.5-5.5 5.5-10 5.5S4.5 15.5 2 12zm3.4-.1c2 .7 4.2 1 6.6 1s4.6-.3 6.6-1c-2 .3-4.2.5-6.6.5s-4.6-.2-6.6-.5z'
  const LIPS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${LIPS_D}"/></svg>`
  // 两颗爱心画在同一个图标里，不会被拆开
  const HEART_D = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z'
  const HEARTS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" transform="translate(0 0) scale(.6)" d="${HEART_D}"/><path fill="currentColor" transform="translate(9.6 9) scale(.6)" d="${HEART_D}"/></svg>`
  const BT = {
    date: ['约会', '<i class="fa-solid fa-martini-glass-citrus"></i>'],
    kiss: ['接吻', LIPS],
    sex: ['爱爱', HEARTS],
  }
  const FA = '"Font Awesome 6 Free"'
  const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
  let bondType = 'date', lpT = 0, lpFired = false, st0 = null, saving = false

  // ---------- 8.2 数据：每个聊天一份，用「角色头像文件名 | 聊天文件名」区分 ----------
  const blank = () => ({ date: { n: 0, first: '' }, kiss: { n: 0, first: '' }, sex: { n: 0, first: '' } })
  function bondOf(make) {
    const k = curKey(); if (!k) return null
    const s = S(); if (!s.bond || typeof s.bond !== 'object') s.bond = {}
    let r = s.bond[k]
    if (!r) { if (!make) return blank(); r = s.bond[k] = blank() }
    BK.forEach(t => { if (!r[t] || typeof r[t] !== 'object') r[t] = { n: 0, first: '' } })
    return r
  }
  function normRec(v) {
    if (!v || typeof v !== 'object') return null
    const o = {}; let ok = false
    for (const t of BK) {
      const x = v[t]
      if (x && typeof x === 'object') ok = true
      const n = x && isFinite(+x.n) ? Math.max(0, Math.floor(+x.n)) : 0
      const f = x && typeof x.first === 'string' ? x.first.slice(0, 60) : ''
      o[t] = { n, first: f }
    }
    return ok ? o : null
  }
  const firstText = (r, t) => r[t].first ? r[t].first + '第一次' + BT[t][0] : '还没有记下第一次' + BT[t][0]
  const noText = d => `NO. ${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())} · 打印于 ${fmtDate(d)}`

  // ---------- 8.3 小票内容和类型下拉栏 ----------
  const biIcon = (t, attr) => `<span class="bi"${attr || ''}>${BT[t][1]}</span>`
  function tpHtml() {
    const r = bondOf(false) || blank(), s = st0 || {}
    const av = (src, ico) => `<span class="av">${src ? `<img alt="" src="${esc(src)}">` : `<i class="fa-solid ${ico}"></i>`}</span>`
    const row = (icon, lab, val) => `<div class="r">${icon}<span class="lb">${lab}</span><b class="v">${val}</b></div>`
    return `<div class="hd"><div class="avs">${av(s.cav, s.cico || 'fa-user')}${HB_SVG}${av(s.uav, 'fa-user')}</div><b class="nm">${esc(s.name || '')} &amp; ${esc(s.user || '我')}</b></div>
      <div class="dl"></div>
      <div class="rows">
        ${row('<i class="ic fa-solid fa-calendar-days"></i>', '陪伴天数', s.days ? s.days + ' 天' : '—')}
        ${row('<i class="ic fa-solid fa-comments"></i>', '双方消息', (s.msgs || 0) + ' 条')}
        ${row('<i class="ic fa-solid fa-pen-nib"></i>', '聊天字数', big(s.words || 0))}
        ${BK.map(t => row(biIcon(t, ` data-bi="${t}" title="点一下 +1，长按 -1"`), BT[t][0] + '次数', r[t].n + ' 次')).join('')}
      </div>
      <div class="gl"></div>
      <div class="fs">${BK.map(t => `<div class="fr" data-fd="${t}">${biIcon(t)}<span class="lb">${esc(firstText(r, t))}</span></div>`).join('')}</div>
      <div class="bc"></div><div class="no">${noText(new Date())}</div>`
  }
  function repaint(print) {
    const tp = bondEl && $('.tp', bondEl); if (!tp) return
    tp.innerHTML = tpHtml()
    if (print) {
      tp.classList.remove('pr'); void tp.offsetWidth; tp.classList.add('pr')
      const tk = $('.tk', bondEl); if (tk) tk.scrollTop = 0
    }
  }
  const ddBtn = () => `${biIcon(bondType)}<span>${BT[bondType][0]}</span><i class="fa-solid fa-chevron-down"></i>`
  function setType(t) {
    if (!BT[t]) return
    bondType = t
    const dd = $('[data-dd]', bondEl); if (!dd) return
    $('[data-ddb]', dd).innerHTML = ddBtn()
    $$('[data-bt]', dd).forEach(b => b.classList.toggle('on', b.dataset.bt === t))
    dd.classList.remove('op')
  }

  // ---------- 8.4 打开小票机：三层（上半截机身 / 小票 / 出纸口和下半截机身） ----------
  function statOpen() {
    const c = ctx()
    if (!hasChar(c)) return toast('先打开一个角色的聊天', 'warning')
    openLeft(false)
    const list = (c.chat || []).filter(m => m && !m.is_system)
    let first = null
    for (const m of list) { first = parseDate(m.send_date); if (first) break }
    const day0 = d => new Date(d.getFullYear(), d.getMonth(), d.getDate())
    const days = first ? Math.max(1, Math.round((day0(new Date()) - day0(first)) / 864e5) + 1) : 0
    let words = 0; for (const m of list) words += countWords(plain(m.mes))
    let name = c.name2 || '', cav = '', cico = 'fa-user'
    if (c.groupId) { const g = (c.groups || []).find(x => String(x.id) === String(c.groupId)); name = g ? g.name : '群聊'; cico = 'fa-users' }
    else { const ch = c.characters && c.characters[c.characterId]; if (ch) { name = ch.name; cav = '/thumbnail?type=avatar&file=' + encodeURIComponent(ch.avatar) } }
    st0 = { name, user: c.name1 || '我', cav, cico, uav: userAv(), days, msgs: list.length, words }
    if (!BT[bondType]) bondType = 'date'
    setTimeout(() => bondShowEl(`<div class="pm">
      <div class="ma">
        <div class="mh"><span class="mt"><i class="fa-solid fa-receipt"></i>小票机</span><button type="button" data-bio="save" title="保存为图片"><i class="fa-solid fa-download"></i></button><button type="button" data-bio="out" title="导出全部角色的羁绊数据"><i class="fa-solid fa-file-export"></i></button><button type="button" data-bio="in" title="导入"><i class="fa-solid fa-file-import"></i></button><button type="button" data-bio="clear" title="清空当前聊天"><i class="fa-solid fa-eraser"></i></button></div>
        <div class="min"><div class="dd" data-dd><button type="button" class="ddb" data-ddb>${ddBtn()}</button><div class="ddm">${BK.map(t => `<button type="button" data-bt="${t}"${t === bondType ? ' class="on"' : ''}>${biIcon(t)}<span>${BT[t][0]}</span></button>`).join('')}</div></div><input type="text" data-bd placeholder="YY年MM月DD日" maxlength="60" autocomplete="off"><button type="button" class="go" data-bk="add">确定</button></div>
      </div>
      <div class="mb"></div>
      <div class="tk"><div class="tsl-cfm" data-cfm></div><div class="tp pr">${tpHtml()}</div></div>
    </div>
    <input type="file" accept=".json,application/json" data-bimp hidden>`), 180)
  }

  // ---------- 8.5 记录：确定、点图标 +1、长按 -1、改初次日期 ----------
  function bump(t, d) {
    const r = bondOf(true); if (!r) return
    r[t].n = Math.max(0, r[t].n + d); save(); repaint(false)
    const el = $(`[data-bi="${t}"]`, bondEl)
    if (el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump') }
    if (d < 0) toast(BT[t][0] + '次数 -1')
  }
  function bondAdd() {
    const inp = $('[data-bd]', bondEl), v = ((inp && inp.value) || '').trim()
    if (!v) return toast('先填写日期', 'warning')
    const r = bondOf(true); if (!r) return
    const x = r[bondType]; x.n++
    if (!x.first) x.first = v.slice(0, 60)
    save(); inp.value = ''; repaint(true)
    toast('已记下一次' + BT[bondType][0], 'success')
  }
  function fdEdit(t) {
    const el = $(`[data-fd="${t}"]`, bondEl); if (!el || $('input', el)) return
    const x = (bondOf(false) || blank())[t]
    el.innerHTML = `${biIcon(t)}<input type="text" data-fdi="${t}" placeholder="YY年MM月DD日" maxlength="60" value="${esc(x.first)}"><button type="button" data-fdok="${t}">保存</button>`
    const i = $('input', el); try { i.focus() } catch (e) {}
  }
  function fdSave(t) {
    const i = $(`[data-fdi="${t}"]`, bondEl); if (!i) return
    const r = bondOf(true); if (!r) return
    r[t].first = i.value.trim().slice(0, 60); save(); repaint(false)
  }

  // ---------- 8.6 保存图片用到的画图工具 ----------
  const loadImg = src => new Promise(res => { if (!src) return res(null); const im = new W.Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src })
  function wrapText(c, text, maxW) {
    const out = []; let line = ''
    for (const ch of String(text)) { if (line && c.measureText(line + ch).width > maxW) { out.push(line); line = ch } else line += ch }
    if (line) out.push(line)
    return out.length ? out : ['']
  }
  // 圆角矩形：r 是 [左上, 右上, 右下, 左下]
  function rrect(c, x, y, w, h, r) {
    const [a, b, d, e] = r
    c.beginPath(); c.moveTo(x + a, y); c.lineTo(x + w - b, y); c.quadraticCurveTo(x + w, y, x + w, y + b)
    c.lineTo(x + w, y + h - d); c.quadraticCurveTo(x + w, y + h, x + w - d, y + h)
    c.lineTo(x + e, y + h); c.quadraticCurveTo(x, y + h, x, y + h - e)
    c.lineTo(x, y + a); c.quadraticCurveTo(x, y, x + a, y); c.closePath()
  }
  // 画图标：x、y 是中心点
  function icon(c, kind, x, y, s, color) {
    c.save(); c.fillStyle = color
    if (kind === 'kiss' || kind === 'sex') {
      const k = s / 24; c.translate(x - s / 2, y - s / 2); c.scale(k, k)
      if (kind === 'kiss') c.fill(new W.Path2D(LIPS_D), 'evenodd')
      else [[0, 0], [9.6, 9]].forEach(([tx, ty]) => { c.save(); c.translate(tx, ty); c.scale(.6, .6); c.fill(new W.Path2D(HEART_D)); c.restore() })
    } else {
      const g = { days: '\uf073', msgs: '\uf086', words: '\uf5ad', date: '\uf561', user: '\uf007', users: '\uf0c0', receipt: '\uf543' }[kind]
      c.font = `900 ${Math.round(s * .8)}px ${FA}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(g, x, y)
    }
    c.restore()
  }

  // ---------- 8.7 保存图片：上半截机身只画标题，接出纸口和完整的小票 ----------
  async function bondSave() {
    const tp = $('.tp', bondEl), ma = $('.ma', bondEl); if (!tp || !ma || saving) return
    saving = true
    try {
      try { if (D.fonts && D.fonts.load) await D.fonts.load(`900 16px ${FA}`) } catch (e) {}
      const cs = el => W.getComputedStyle(el)
      const acc = cs(ma).backgroundColor, onAcc = cs(ma).color
      const pp = cs(tp).backgroundColor, ink = cs(tp).color, font = cs(tp).fontFamily
      const vEl = $('.r .v', tp), frEl = $('.fr', tp), dlEl = $('.dl', tp), noEl = $('.no', tp)
      const pa = vEl ? cs(vEl).color : ink, pm = frEl ? cs(frEl).color : ink, pl = dlEl ? cs(dlEl).borderTopColor : pm
      const mono = noEl ? cs(noEl).fontFamily : 'monospace'
      const s = st0 || {}, r = bondOf(false) || blank(), now = new Date()
      const [ca, ua] = await Promise.all([loadImg(s.cav), loadImg(s.uav)])
      const CW = 330, TX = 14, TW = CW - 28, PAD = 16, MA_H = 44, MB_H = 20
      const x0 = TX + PAD, x1 = TX + TW - PAD, cx = TX + TW / 2
      // 先量出小票高度
      const meas = D.createElement('canvas').getContext('2d'); meas.font = `12px ${font}`
      const fLines = BK.map(t => wrapText(meas, firstText(r, t), x1 - x0 - 26))
      let th = 20 + 50 + 8 + 20 + 12 + 1 + 10 + 6 * 18 + 5 * 10 + 14 + 1 + 12
      fLines.forEach((ls, i) => { th += Math.max(16, ls.length * 17) + (i ? 8 : 0) })
      th += 16 + 26 + 4 + 14 + 14
      const H = MA_H + th + 12, K = 2
      const cv = D.createElement('canvas'); cv.width = CW * K; cv.height = H * K
      const c = cv.getContext('2d'); c.scale(K, K)
      // 最下层：出纸口和下半截机身
      c.save(); c.shadowColor = 'rgba(0,0,0,.3)'; c.shadowBlur = 10; c.shadowOffsetY = 4
      c.fillStyle = acc; rrect(c, 0, MA_H - 4, CW, MB_H + 4, [0, 0, 14, 14]); c.fill(); c.restore()
      c.fillStyle = 'rgba(0,0,0,.1)'; rrect(c, 0, MA_H - 4, CW, MB_H + 4, [0, 0, 14, 14]); c.fill()
      c.fillStyle = 'rgba(0,0,0,.45)'; rrect(c, 10, MA_H, CW - 20, 8, [0, 0, 4, 4]); c.fill()
      // 中间层：小票，底边锯齿
      const TY = MA_H
      c.save(); c.shadowColor = 'rgba(0,0,0,.25)'; c.shadowBlur = 8; c.shadowOffsetY = 3
      c.fillStyle = pp; c.beginPath(); c.moveTo(TX, TY); c.lineTo(TX + TW, TY); c.lineTo(TX + TW, TY + th)
      for (let x = TX + TW; x > TX; x -= 10) { c.lineTo(Math.max(TX, x - 5), TY + th + 5); c.lineTo(Math.max(TX, x - 10), TY + th) }
      c.closePath(); c.fill(); c.restore()
      let y = TY + 20
      const av = (im, ax, ay, ico) => {
        c.save(); c.beginPath(); c.arc(ax, ay, 25, 0, Math.PI * 2); c.closePath(); c.fillStyle = pl; c.fill(); c.clip()
        if (im) { const sc = Math.max(50 / im.width, 50 / im.height), w = im.width * sc, h = im.height * sc; c.drawImage(im, ax - w / 2, ay - h / 2, w, h) }
        else icon(c, ico, ax, ay, 22, pm)
        c.restore()
      }
      av(ca, cx - 80, y + 25, s.cico === 'fa-users' ? 'users' : 'user')
      av(ua, cx + 80, y + 25, 'user')
      // 心跳线
      const hp = HB_PTS.split(' ').map(p => p.split(',').map(Number)), hx = cx - 50, hy = y + 10
      c.save(); c.strokeStyle = pa; c.lineWidth = 2.2; c.lineJoin = 'round'; c.lineCap = 'round'; c.beginPath()
      hp.forEach(([px, py], i) => { const X = hx + px / 120 * 100, Y = hy + py / 32 * 30; if (i) c.lineTo(X, Y); else c.moveTo(X, Y) })
      c.stroke(); c.restore()
      y += 50 + 8
      c.fillStyle = ink; c.font = `700 15px ${font}`; c.textAlign = 'center'; c.textBaseline = 'top'
      c.fillText(`${s.name || ''} & ${s.user || '我'}`, cx, y, x1 - x0)
      y += 20 + 12
      c.save(); c.strokeStyle = pl; c.lineWidth = 1; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(x0, y + .5); c.lineTo(x1, y + .5); c.stroke(); c.restore()
      y += 1 + 10
      const rows = [['days', '陪伴天数', s.days ? s.days + ' 天' : '—'], ['msgs', '双方消息', (s.msgs || 0) + ' 条'], ['words', '聊天字数', big(s.words || 0)]]
        .concat(BK.map(t => [t, BT[t][0] + '次数', r[t].n + ' 次']))
      rows.forEach(([ik, lab, val], i) => {
        const my = y + 9
        icon(c, ik, x0 + 9, my, 18, pm)
        c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillStyle = ink; c.font = `13px ${font}`; c.fillText(lab, x0 + 28, my)
        c.textAlign = 'right'; c.fillStyle = pa; c.font = `700 13px ${font}`; c.fillText(val, x1, my)
        y += 18 + (i < rows.length - 1 ? 10 : 0)
      })
      y += 14
      const g = c.createLinearGradient(x0, 0, x1, 0)
      g.addColorStop(0, 'rgba(154,154,154,0)'); g.addColorStop(.2, '#9A9A9A'); g.addColorStop(.8, '#9A9A9A'); g.addColorStop(1, 'rgba(154,154,154,0)')
      c.fillStyle = g; c.fillRect(x0, y, x1 - x0, 1)
      y += 1 + 12
      fLines.forEach((ls, i) => {
        if (i) y += 8
        icon(c, BK[i], x0 + 8, y + 8, 16, pm)
        c.fillStyle = pm; c.font = `12px ${font}`; c.textAlign = 'left'; c.textBaseline = 'middle'
        ls.forEach((l, j) => c.fillText(l, x0 + 26, y + 8 + j * 17))
        y += Math.max(16, ls.length * 17)
      })
      y += 16
      // 条形码：60% 宽
      const bw = Math.round(TW * .6), bx = Math.round(cx - bw / 2)
      c.save(); c.globalAlpha = .5; c.fillStyle = ink
      for (let x = 0; x < bw; x += 11) [[0, 2], [3, 4], [7, 10]].forEach(([a, b]) => { const w = Math.min(b, bw - x) - a; if (w > 0) c.fillRect(bx + x + a, y, w, 26) })
      c.restore()
      y += 26 + 4
      c.fillStyle = pm; c.font = `10px ${mono}`; c.textAlign = 'center'; c.textBaseline = 'top'
      c.fillText(noText(now), cx, y)
      // 最上层：出纸口以上的机身，只画标题，不画按钮和输入栏
      c.save(); c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = 6; c.shadowOffsetY = 3
      c.fillStyle = acc; rrect(c, 0, 0, CW, MA_H, [16, 16, 4, 4]); c.fill(); c.restore()
      icon(c, 'receipt', 22, MA_H / 2, 15, onAcc)
      c.fillStyle = onAcc; c.font = `700 13px ${font}`; c.textAlign = 'left'; c.textBaseline = 'middle'
      c.fillText('小票机', 34, MA_H / 2)
      const url = cv.toDataURL('image/png')
      const fname = `羁绊小票_${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}.png`
      try { const a = D.createElement('a'); a.href = url; a.download = fname; D.body.appendChild(a); a.click(); a.remove() } catch (e) {}
      const old = $('.sv', bondEl); if (old) old.remove()
      const sv = D.createElement('div'); sv.className = 'sv'; sv.dataset.sv = '1'
      sv.innerHTML = `<img alt="羁绊小票" src="${url}"><span>如果没有自动下载，长按图片保存；点空白处关闭</span>`
      bondEl.appendChild(sv)
    } catch (e) {
      console.error('[左栏] 保存图片', e)
      toast('图片没能生成：' + (e && e.message || e), 'error')
    } finally { saving = false }
  }

  // ---------- 8.8 导出 / 导入 / 清空羁绊数据 ----------
  function bondExport() {
    const data = S().bond || {}, n = Object.keys(data).length
    if (!n) return toast('还没有羁绊数据可以导出', 'warning')
    const out = { format: 'ts-bond', version: 1, exported: new Date().toISOString(), data }
    const d = new Date()
    const a = D.createElement('a')
    a.href = W.URL.createObjectURL(new W.Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }))
    a.download = `羁绊数据_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}.json`
    D.body.appendChild(a); a.click()
    setTimeout(() => { W.URL.revokeObjectURL(a.href); a.remove() }, 1000)
    toast(`已导出 ${n} 个聊天的羁绊数据`, 'success')
  }
  // 只认本格式；同一个聊天整条替换，不叠加；文件里没有的聊天保持不动
  function bondImport(text) {
    let j
    try { j = JSON.parse(text) } catch (e) { return toast('文件读不出来，不是有效的 json', 'error') }
    if (!j || j.format !== 'ts-bond' || !j.data || typeof j.data !== 'object' || Array.isArray(j.data)) return toast('这不是羁绊数据文件', 'error')
    const s = S(), all = Object.assign({}, (s.bond && typeof s.bond === 'object') ? s.bond : {})
    let n = 0, bad = 0
    for (const [k, v] of Object.entries(j.data)) {
      if (BAD_KEYS.has(k) || !k.includes('|')) { bad++; continue }
      const r = normRec(v); if (!r) { bad++; continue }
      all[k] = r; n++
    }
    s.bond = all; save(); repaint(false)
    toast(`已导入 ${n} 个聊天的羁绊数据` + (bad ? `，跳过 ${bad} 条无法识别的数据` : ''), 'success')
  }
  function bondClear() {
    if (!curKey()) return
    cfShow($('[data-cfm]', bondEl), '确认清空当前聊天的羁绊数据？', '约会、接吻、爱爱的次数和第一次的日期都会清空，其他聊天不受影响', () => {
      const k = curKey(), s = S()
      if (k && s.bond) delete s.bond[k]
      save(); repaint(false); toast('已清空')
    })
  }

  // ---------- 8.9 小票机的事件 ----------
  function bondClick(e) {
    const t = e.target
    const sv = t.closest && t.closest('[data-sv]')
    if (sv) { if (t.tagName !== 'IMG') sv.remove(); return }
    // 点下拉栏以外的地方，下拉栏收起
    const dd = $('[data-dd]', bondEl)
    if (dd && !(t.closest && t.closest('[data-dd]'))) dd.classList.remove('op')
    if (t === bondEl) return bondClose()   // 点空白处关闭
    if (cfClick(e)) return
    if (t.closest('input')) return
    if (t.closest('[data-ddb]')) { dd.classList.toggle('op'); return }
    const bt = t.closest('[data-bt]'); if (bt) return setType(bt.dataset.bt)
    if (t.closest('[data-bk]')) return bondAdd()
    const io = t.closest('[data-bio]')
    if (io) {
      const a = io.dataset.bio
      if (a === 'save') return void bondSave()
      if (a === 'out') return bondExport()
      if (a === 'in') return void $('[data-bimp]', bondEl).click()
      return bondClear()
    }
    const ok = t.closest('[data-fdok]'); if (ok) return fdSave(ok.dataset.fdok)
    const bi = t.closest('[data-bi]')
    if (bi) { if (lpFired) { lpFired = false; return } return bump(bi.dataset.bi, 1) }
    const fd = t.closest('[data-fd]'); if (fd) return fdEdit(fd.dataset.fd)
  }
  function bondChange(e) {
    const t = e.target
    if (!t.matches || !t.matches('[data-bimp]') || !t.files || !t.files[0]) return
    const r = new FileReader(); r.onload = () => { bondImport(String(r.result || '')); t.value = '' }; r.readAsText(t.files[0])
  }
  function bondDown(e) {
    const b = e.target.closest && e.target.closest('[data-bi]'); if (!b || b.closest('[data-dd]')) return
    lpFired = false; clearTimeout(lpT)
    lpT = setTimeout(() => { lpFired = true; bump(b.dataset.bi, -1) }, 550)
  }
  const bondUp = () => clearTimeout(lpT)
  function bondKey(e) {
    if (!e.target.matches || !e.target.matches('input')) return
    e.stopPropagation()   // 别触发酒馆的全局快捷键
    if (e.key !== 'Enter' || e.isComposing) return
    if (e.target.matches('[data-bd]')) bondAdd()
    else if (e.target.dataset.fdi) fdSave(e.target.dataset.fdi)
  }
  function bondBind() {
    bondEl.addEventListener('click', bondClick)
    bondEl.addEventListener('change', bondChange)
    bondEl.addEventListener('pointerdown', bondDown)
    bondEl.addEventListener('pointerup', bondUp)
    bondEl.addEventListener('pointercancel', bondUp)
    bondEl.addEventListener('pointerleave', bondUp)
    bondEl.addEventListener('contextmenu', e => { if (e.target.closest && e.target.closest('[data-bi]')) e.preventDefault() })
    bondEl.addEventListener('keydown', bondKey)
  }

  // ==================== 9. 导入 ====================
  // ---------- 9.1 类型：键、名称、图标、量词、可选的文件 ----------
  const IO_TYPES = [
    ['char', '角色', 'fa-user', '个', '.png,.json,.charx,.yaml,.yml,.byaf'],
    ['preset', '预设', 'fa-sliders', '个', '.json'],
    ['world', '世界书', 'fa-book', '本', '.json'],
    ['chat', '聊天记录', 'fa-comments', '条', '.jsonl,.json'],
    ['regex', '正则', 'fa-code', '条', '.json'],
    ['script', '插件', 'fa-puzzle-piece', '个', '.json'],
    ['theme', '美化', 'fa-palette', '个', '.json'],
    ['bg', '背景', 'fa-image', '张', 'image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif'],
  ]
  const IO_T = Object.fromEntries(IO_TYPES.map(x => [x[0], x]))
  // 酒馆自带的导入入口
  const IO_INPUT = {
    char: ['#character_import_file'],
    chat: ['#chat_import_file'],
    world: ['#world_import_file'],
    cc: ['#openai_preset_import_file'],
    tg: ['[data-preset-manager-file="textgenerationwebui"]'],
    theme: ['#ui_preset_import_file'],
    bg: ['#add_bg_button'],
  }
  let ioEl = null, ioFile = null, ioBusy = false, ioType = ''  // ---------- 9.2 识别文件内容 ----------
  const extOf = f => String(f.name.split('.').pop() || '').toLowerCase()
  const readJson = async f => { try { return JSON.parse(await f.text()) } catch (e) { return undefined } }
  // png 里有没有角色数据（tEXt / iTXt 里的 chara 或 ccv3）
  async function pngHasChar(file) {
    try {
      const b = new Uint8Array(await file.arrayBuffer())
      if (b.length < 16 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4E || b[3] !== 0x47) return false
      const dv = new DataView(b.buffer)
      let p = 8
      while (p + 8 <= b.length) {
        const len = dv.getUint32(p), type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7])
        if (type === 'tEXt' || type === 'iTXt') {
          let kw = ''
          for (let i = p + 8; i < p + 8 + Math.min(len, 80) && b[i]; i++) kw += String.fromCharCode(b[i])
          if (kw === 'chara' || kw === 'ccv3') return true
        }
        if (type === 'IEND') break
        p += 12 + len
      }
    } catch (e) {}
    return false
  }
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x)
  const isRegex = x => isObj(x) && typeof x.findRegex === 'string'
  const isScript = x => isObj(x) && (
    (typeof x.content === 'string' && (x.type === 'script' || ('button' in x) || ('buttons' in x) || ('info' in x))) ||
    (x.type === 'folder' && Array.isArray(x.scripts)))
  const isChar = j => isObj(j) && ((typeof j.spec === 'string' && /chara_card/.test(j.spec)) || (isObj(j.data) && j.data.name && 'first_mes' in j.data) || (j.name && 'first_mes' in j) || !!j.char_name)
  const isCC = j => isObj(j) && (Array.isArray(j.prompts) || Array.isArray(j.prompt_order) || 'openai_max_context' in j || 'chat_completion_source' in j)
  const isTG = j => isObj(j) && ('rep_pen' in j || 'repetition_penalty' in j) && ('temp' in j || 'temperature' in j)
  const isWorld = j => isObj(j) && isObj(j.entries)
  const isTheme = j => isObj(j) && ('main_text_color' in j || 'blur_tint_color' in j || 'chat_tint_color' in j)
  const isImg = f => /^image\//.test(f.type) || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'].includes(extOf(f))
  // 酒馆助手脚本：新建 id，全部关闭
  function normScript(x) {
    if (!isObj(x)) return null
    if (x.type === 'folder' || Array.isArray(x.scripts)) {
      return { type: 'folder', enabled: false, id: uuid(), name: String(x.name || '导入的文件夹'), icon: String(x.icon || 'fa-solid fa-folder'), color: String(x.color || ''),
        scripts: (x.scripts || []).map(normScript).filter(s => s && s.type === 'script') }
    }
    if (typeof x.content !== 'string') return null
    const b = isObj(x.button) ? x.button : { enabled: true, buttons: Array.isArray(x.buttons) ? x.buttons : [] }
    return { type: 'script', enabled: false, id: uuid(), name: String(x.name || '导入的脚本'), content: x.content, info: String(x.info || ''),
      button: { enabled: b.enabled !== false, buttons: Array.isArray(b.buttons) ? b.buttons : [] },
      data: isObj(x.data) ? x.data : {} }
  }
  const scriptCount = t => t.type === 'folder' ? t.scripts.length : 1
  function curCharName() {
    const c = ctx(); if (!hasChar(c)) return ''
    if (c.groupId) { const g = (c.groups || []).find(x => String(x.id) === String(c.groupId)); return g ? g.name : '群聊' }
    return (c.characters[c.characterId] || {}).name || ''
  }

  // ---------- 9.3 写入：酒馆自带入口、接口、正则、酒馆助手脚本 ----------
  async function viaInput(k, file) {
    const el = (IO_INPUT[k] || []).map(s => $(s)).find(Boolean); if (!el) return false
    try { const dt = new W.DataTransfer(); dt.items.add(file); el.files = dt.files } catch (e) { return false }
    el.dispatchEvent(new W.Event('input', { bubbles: true }))
    el.dispatchEvent(new W.Event('change', { bubbles: true }))
    await wait(1200)
    return true
  }
  function hdr() { const h = Object.assign({}, ctx().getRequestHeaders()); delete h['Content-Type']; delete h['content-type']; return h }
  async function postForm(url, fd) { try { const r = await fetch(url, { method: 'POST', headers: hdr(), body: fd, cache: 'no-cache' }); return r.ok } catch (e) { return false } }
  const IO_API = {
    async char(f) {
      const fd = new W.FormData(); fd.append('avatar', f); fd.append('file_type', extOf(f))
      const ok = await postForm('/api/characters/import', fd)
      if (ok) { try { await ctx().getCharacters() } catch (e) {} }
      return ok
    },
    async chat(f) {
      const c = ctx(); if (!c || c.groupId || !hasChar(c)) return false
      const ch = c.characters[c.characterId]; if (!ch) return false
      const fd = new W.FormData()
      fd.append('avatar_url', ch.avatar); fd.append('file_type', extOf(f))
      fd.append('user_name', c.name1 || 'User'); fd.append('character_name', ch.name); fd.append('avatar', f)
      return postForm('/api/chats/import', fd)
    },
    async bg(f) { const fd = new W.FormData(); fd.append('avatar', f); return postForm('/api/backgrounds/upload', fd) },
  }
  // 正则：写入全局，同名加 (2)，不覆盖
  function importRegex(list) {
    const c = ctx(), es = c.extensionSettings
    if (!Array.isArray(es.regex)) es.regex = []
    const names = new Set(es.regex.map(r => r && r.scriptName))
    let n = 0
    for (const r0 of list) {
      const r = JSON.parse(JSON.stringify(r0))
      r.id = uuid()
      const base = String(r.scriptName || '导入的正则'); let nm = base, i = 2
      while (names.has(nm)) nm = `${base}(${i++})`
      r.scriptName = nm; names.add(nm)
      if (typeof r.replaceString !== 'string') r.replaceString = ''
      if (!Array.isArray(r.trimStrings)) r.trimStrings = []
      if (!Array.isArray(r.placement)) r.placement = [1, 2]
      r.disabled = !!r.disabled
      es.regex.push(r); n++
    }
    if (n && c.saveSettingsDebounced) c.saveSettingsDebounced()
    return n
  }
  // 插件（酒馆助手脚本）：通过酒馆助手 4.x 的脚本接口写入全局脚本库，同名加 (2)
  async function importScripts(list) {
    const TH = W.TavernHelper || window.TavernHelper
    const withNames = old => {
      const names = new Set((old || []).map(t => t && t.name))
      return list.map(t0 => {
        const t = JSON.parse(JSON.stringify(t0)), base = t.name; let nm = base, i = 2
        while (names.has(nm)) nm = `${base}(${i++})`
        t.name = nm; names.add(nm); return t
      })
    }
    if (TH && typeof TH.updateScriptTreesWith === 'function') {
      await TH.updateScriptTreesWith(trees => (trees || []).concat(withNames(trees)), { type: 'global' })
    } else if (TH && typeof TH.getScriptTrees === 'function' && typeof TH.replaceScriptTrees === 'function') {
      const old = TH.getScriptTrees({ type: 'global' }) || []
      await TH.replaceScriptTrees(old.concat(withNames(old)), { type: 'global' })
    } else throw new Error('导入酒馆助手脚本需要安装酒馆助手，本扩展其它功能不需要它')
    return list.reduce((s, t) => s + scriptCount(t), 0)
  }

  // ---------- 9.4 按选的类型逐个导入，结束后提示结果 ----------
  async function ioRun(type, files) {
    const [, zh, , unit] = IO_T[type]
    const skip = [], fail = []
    let n = 0
    if (type === 'chat' && !hasChar(ctx())) return toast('先打开一个角色的聊天', 'warning')
    const who = type === 'chat' ? curCharName() : ''
    toast(`正在导入 ${files.length} 个文件…`)
    if (type === 'regex' || type === 'script') {
      const list = []
      for (const f of files) {
        const j = await readJson(f)
        const arr = Array.isArray(j) ? j : [j]
        const ok = type === 'regex' ? arr.length && arr.every(isRegex) : arr.length && arr.every(isScript)
        if (!ok) { skip.push(f.name); continue }
        if (type === 'regex') list.push(...arr); else list.push(...arr.map(normScript).filter(Boolean))
      }
      try { if (list.length) n = type === 'regex' ? importRegex(list) : await importScripts(list) }
      catch (e) { fail.push(e && e.message || String(e)) }
    } else {
      for (const f of files) {
        let k = type
        if (type === 'bg') { if (!isImg(f)) { skip.push(f.name); continue } }
        else if (type === 'chat') { if (!['jsonl', 'json'].includes(extOf(f))) { skip.push(f.name); continue } }
        else if (type === 'char') {
          const ext = extOf(f)
          if (ext === 'png') { if (!(await pngHasChar(f))) { skip.push(f.name + '（图片里没有角色数据）'); continue } }
          else if (ext === 'json') { if (!isChar(await readJson(f))) { skip.push(f.name); continue } }
          else if (!['charx', 'yaml', 'yml', 'byaf'].includes(ext)) { skip.push(f.name); continue }
        } else {
          const j = await readJson(f)
          if (type === 'preset') { if (isCC(j)) k = 'cc'; else if (isTG(j)) k = 'tg'; else { skip.push(f.name); continue } }
          else if (type === 'world' && !isWorld(j)) { skip.push(f.name); continue }
          else if (type === 'theme' && !isTheme(j)) { skip.push(f.name); continue }
        }
        try {
          let ok = await viaInput(k, f)
          if (!ok && IO_API[k]) ok = await IO_API[k](f)
          if (ok) n++; else fail.push(f.name + '：没找到酒馆的导入入口')
        } catch (e) { fail.push(f.name + '：' + (e && e.message || e)) }
      }
    }
    const tail = type === 'script' ? '，已保持关闭，请到酒馆助手里手动打开' : type === 'chat' ? `，导入到「${who}」` : ''
    if (n) toast(`已导入${zh} ${n} ${unit}` + tail, 'success', { timeOut: 8000 })
    if (skip.length) toast(`不像是${zh}文件，已跳过：` + skip.join('、'), 'warning', { timeOut: 0, extendedTimeOut: 0 })
    if (fail.length) toast('没导入成功：' + fail.join('；'), 'error', { timeOut: 0, extendedTimeOut: 0 })
  }

  // ---------- 9.5 导入窗口：点导入 → 选类型 → 选文件（可多选）→ 导入 ----------
  const ioHtml = () => `<b class="t">导入</b>
    <div class="grid">${IO_TYPES.map(([k, zh, ico]) => `<button type="button" data-t="${k}"><i class="fa-solid ${ico}"></i><span>${zh}</span></button>`).join('')}</div>
    <button type="button" class="no" data-no>取消</button>`
  function ioOpen() {
    if (ioBusy) return toast('上一批还在导入，请稍等')
    openLeft(false)
    if (ioEl.open) return
    try { if (typeof ioEl.showModal === 'function') { ioEl.showModal(); return } } catch (e) {}
    ioEl.setAttribute('open', '')
  }
  function ioClose() { try { if (ioEl.open) ioEl.close() } catch (e) {} ioEl.removeAttribute('open') }
  function onIo(e) {
    if (e.target === ioEl) {   // 点窗口外面关闭
      const r = ioEl.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) ioClose()
      return
    }
    if (e.target.closest('[data-no]')) return ioClose()
    const b = e.target.closest('[data-t]'); if (!b) return
    ioType = b.dataset.t
    ioClose()
    if (ioType === 'chat' && !hasChar(ctx())) return toast('先打开一个角色的聊天', 'warning')
    ioFile.accept = IO_T[ioType][4]
    ioFile.value = ''
    ioFile.click()
  }
  async function onIoFiles() {
    const files = [...(ioFile.files || [])]
    ioFile.value = ''
    if (!files.length || !IO_T[ioType]) return
    ioBusy = true
    try { await ioRun(ioType, files) } finally { ioBusy = false }
  }

  // ==================== 10. 装载、卸下与启动 ====================
  // ---------- 10.1 装载 ----------
  function setup() {
    if ($('#tsl-style')) return
    const st = D.createElement('style'); st.id = 'tsl-style'; st.textContent = CSS; D.head.appendChild(st)
    btn = D.createElement('button'); btn.id = 'tsl-btn'; btn.type = 'button'
    scrim = D.createElement('div'); scrim.id = 'tsl-scrim'
    dim = D.createElement('div'); dim.id = 'tsl-dim'
    side = D.createElement('div'); side.id = 'tsl-side'; side.setAttribute('role', 'navigation'); side.setAttribute('aria-label', '左侧边栏')
    pg = D.createElement('div'); pg.id = 'tsl-pg'
    pg.innerHTML = '<div class="h"><b>搜索聊天</b></div><input type="search" class="tsl-q" placeholder="输入关键词" autocomplete="off"><div class="body"></div><div class="fade"></div>'
    card = D.createElement('div'); card.id = 'tsl-card'
    bondEl = D.createElement('div'); bondEl.id = 'tsl-bond'
    // 新建卡片里「导入聊天」的备用文件选择
    impFile = D.createElement('input'); impFile.id = 'tsl-imp'; impFile.type = 'file'; impFile.accept = '.jsonl,.json'; impFile.hidden = true
    // 导入窗口和它的文件选择（可多选）
    ioEl = D.createElement('dialog'); ioEl.id = 'tsl-io'; ioEl.innerHTML = ioHtml()
    ioFile = D.createElement('input'); ioFile.id = 'tsl-io-file'; ioFile.type = 'file'; ioFile.multiple = true; ioFile.setAttribute('multiple', ''); ioFile.hidden = true
    D.body.append(scrim, side, dim, pg, card, bondEl, impFile, ioEl, ioFile, btn)
    build(); syncLeft(); musicBind(); bondBind(); musicShow()
    btn.addEventListener('click', onBtn)
    scrim.addEventListener('click', () => openLeft(false))
    dim.addEventListener('click', () => { cardClose(); bondClose() })
    side.addEventListener('click', onSide)
    pg.addEventListener('click', onPg); pg.addEventListener('input', onPg); pg.addEventListener('keydown', onPg)
    card.addEventListener('click', onCard)
    impFile.addEventListener('change', () => { const f = impFile.files && impFile.files[0]; if (f) importOwn(f, impFile.__before) })
    ioEl.addEventListener('click', onIo)
    ioEl.addEventListener('keydown', e => e.stopPropagation())
    ioEl.addEventListener('cancel', e => { e.preventDefault(); ioClose() })   // 返回键 / Esc
    ioFile.addEventListener('change', onIoFiles)
    // 右侧边栏打开时，左边的都收起来
    mo = new W.MutationObserver(() => {
      if (!root.classList.contains('ts-open')) return
      if (root.classList.contains('tsl-open')) openLeft(false)
      if (isOn(pg)) pgOpen(false)
      if (isOn(card)) cardClose()
      if (isOn(bondEl)) bondClose()
    })
    mo.observe(root, { attributes: true, attributeFilter: ['class'] })
  }

  // ---------- 10.2 卸下 ----------
  function destroy() {
    clearTimeout(qT); clearTimeout(hitT); clearTimeout(lpT); recTok++
    if (mo) { mo.disconnect(); mo = null }
    unmark()
    try { musicDestroy() } catch (e) {}
    try { if (ioEl && ioEl.open) ioEl.close() } catch (e) {}
    const stc = D.getElementById('chat_import_file'); if (stc && impHook) stc.removeEventListener('change', impHook)
    impHook = null
    for (const id of ['tsl-style', 'tsl-btn', 'tsl-scrim', 'tsl-dim', 'tsl-side', 'tsl-pg', 'tsl-card', 'tsl-bond', 'tsl-imp', 'tsl-io', 'tsl-io-file']) { const el = D.getElementById(id); if (el) el.remove() }
    btn = scrim = dim = side = pg = card = bondEl = impFile = ioEl = ioFile = null
    cfHost = null; cfFn = null
    root.classList.remove('tsl-open')
    if (W.__tsLeft && W.__tsLeft.destroy === destroy) delete W.__tsLeft
  }
  W.__tsLeft = { destroy }
  window.addEventListener('pagehide', () => { try { destroy() } catch (e) {} })

  // ---------- 10.3 启动：等酒馆准备好再装载 ----------
  let tries = 0
  ;(function boot() {
    try {
      if (!D.body || !ctx()) { if (++tries < 40) setTimeout(boot, 500); return }
      setup()
    } catch (e) {
      console.error('[左栏]', e)
      if (W.toastr) W.toastr.error(String(e && e.stack || e).slice(0, 300), '左侧边栏脚本出错', { timeOut: 0, extendedTimeOut: 0 })
    }
  })()
})()
// —— 左侧边栏合并版结束 ——
