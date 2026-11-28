/*
 * domshim.js - Minimal hand-rolled DOM/window/AudioContext shim.
 *
 * Node builtins ONLY (no jsdom, no canvas - unavailable offline). This is
 * just enough of the browser surface for src/ui (render.js, app.js, audio.js,
 * layout.js) to load and for the FEAT-003 smoke test to:
 *   - create elements (createElement / createElementNS)
 *   - build a tree (appendChild / removeChild / firstChild / classList / style)
 *   - attach listeners (addEventListener) and dispatch pointer/touch events
 *   - read window.innerWidth / innerHeight for the viewport
 *
 * install() patches the given global (default: globalThis) with document,
 * window, navigator and an AudioContext stub. It returns a handle with an
 * uninstall() to restore the previous globals so suites stay isolated.
 *
 * Nothing here touches the network or the real filesystem.
 */
'use strict';

// ---- Event ----
function ShimEvent(type, opts) {
  opts = opts || {};
  this.type = type;
  this.cancelable = opts.cancelable !== false;
  this.bubbles = !!opts.bubbles;
  this.defaultPrevented = false;
  this.target = null;
  this.currentTarget = null;
  this.clientX = opts.clientX || 0;
  this.clientY = opts.clientY || 0;
  this.pointerType = opts.pointerType || 'touch';
}
ShimEvent.prototype.preventDefault = function () { this.defaultPrevented = true; };
ShimEvent.prototype.stopPropagation = function () {};

// ---- classList ----
function ClassList(node) {
  this._node = node;
  this._set = {};
  this._order = [];
}
ClassList.prototype._sync = function () {
  this._node._className = this._order.join(' ');
};
ClassList.prototype.add = function () {
  for (var i = 0; i < arguments.length; i++) {
    var c = arguments[i];
    if (c && !this._set[c]) { this._set[c] = true; this._order.push(c); }
  }
  this._sync();
};
ClassList.prototype.remove = function () {
  for (var i = 0; i < arguments.length; i++) {
    var c = arguments[i];
    if (this._set[c]) {
      delete this._set[c];
      var idx = this._order.indexOf(c);
      if (idx >= 0) { this._order.splice(idx, 1); }
    }
  }
  this._sync();
};
ClassList.prototype.contains = function (c) { return !!this._set[c]; };
ClassList.prototype.toggle = function (c, force) {
  var has = this.contains(c);
  var want = (force === undefined) ? !has : !!force;
  if (want) { this.add(c); } else { this.remove(c); }
  return want;
};
ClassList.prototype._reset = function (str) {
  this._set = {}; this._order = [];
  String(str || '').split(/\s+/).forEach(function (c) {
    if (c) { if (!this._set[c]) { this._set[c] = true; this._order.push(c); } }
  }, this);
};

// ---- style ----
function Style() {}
Style.prototype.setProperty = function (k, v) { this['_' + k] = v; };
Style.prototype.getPropertyValue = function (k) { return this['_' + k]; };

// ---- Element ----
function Element(tagName, ownerDocument, ns) {
  this.tagName = String(tagName);
  this.nodeName = this.tagName.toUpperCase();
  this.ownerDocument = ownerDocument;
  this.namespaceURI = ns || null;
  this.childNodes = [];
  this.parentNode = null;
  this.attributes = {};
  this.style = new Style();
  this._className = '';
  this._classList = new ClassList(this);
  this._text = '';
  this._listeners = {};
  this.disabled = false;
  this.value = '';
  this.nodeType = 1;
}

Object.defineProperty(Element.prototype, 'className', {
  get: function () { return this._className; },
  set: function (v) {
    this._className = String(v == null ? '' : v);
    this._classList._reset(this._className);
  }
});

Object.defineProperty(Element.prototype, 'classList', {
  get: function () { return this._classList; }
});

Object.defineProperty(Element.prototype, 'firstChild', {
  get: function () { return this.childNodes.length ? this.childNodes[0] : null; }
});
Object.defineProperty(Element.prototype, 'lastChild', {
  get: function () { return this.childNodes.length ? this.childNodes[this.childNodes.length - 1] : null; }
});
Object.defineProperty(Element.prototype, 'children', {
  get: function () {
    return this.childNodes.filter(function (n) { return n.nodeType === 1; });
  }
});

Object.defineProperty(Element.prototype, 'textContent', {
  get: function () {
    if (this.childNodes.length === 0) { return this._text; }
    var out = '';
    for (var i = 0; i < this.childNodes.length; i++) {
      var c = this.childNodes[i];
      out += (c.nodeType === 3) ? c._text : c.textContent;
    }
    return out;
  },
  set: function (v) {
    // Setting textContent replaces all children with a single text value.
    this.childNodes = [];
    this._text = String(v == null ? '' : v);
  }
});

Element.prototype.appendChild = function (child) {
  if (!child) { return child; }
  if (child.parentNode) { child.parentNode.removeChild(child); }
  child.parentNode = this;
  this.childNodes.push(child);
  return child;
};
Element.prototype.removeChild = function (child) {
  var idx = this.childNodes.indexOf(child);
  if (idx >= 0) { this.childNodes.splice(idx, 1); child.parentNode = null; }
  return child;
};
Element.prototype.insertBefore = function (child, ref) {
  if (!ref) { return this.appendChild(child); }
  var idx = this.childNodes.indexOf(ref);
  if (idx < 0) { return this.appendChild(child); }
  if (child.parentNode) { child.parentNode.removeChild(child); }
  child.parentNode = this;
  this.childNodes.splice(idx, 0, child);
  return child;
};
Element.prototype.setAttribute = function (k, v) {
  this.attributes[k] = String(v);
  if (k === 'class') { this.className = String(v); }
};
Element.prototype.getAttribute = function (k) {
  return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
};
Element.prototype.removeAttribute = function (k) { delete this.attributes[k]; };
Element.prototype.hasAttribute = function (k) {
  return Object.prototype.hasOwnProperty.call(this.attributes, k);
};
Element.prototype.setAttributeNS = function (ns, k, v) { this.setAttribute(k, v); };

Element.prototype.addEventListener = function (type, fn) {
  if (!this._listeners[type]) { this._listeners[type] = []; }
  this._listeners[type].push(fn);
};
Element.prototype.removeEventListener = function (type, fn) {
  var ls = this._listeners[type];
  if (!ls) { return; }
  var idx = ls.indexOf(fn);
  if (idx >= 0) { ls.splice(idx, 1); }
};
Element.prototype.dispatchEvent = function (evt) {
  evt.target = evt.target || this;
  evt.currentTarget = this;
  var ls = (this._listeners[evt.type] || []).slice();
  for (var i = 0; i < ls.length; i++) {
    ls[i].call(this, evt);
  }
  return !evt.defaultPrevented;
};

// Find all descendant elements carrying a data-id attribute (used by the
// smoke test to locate rendered buttons in the tree).
Element.prototype.querySelectorAll = function (selector) {
  var out = [];
  // Support a tiny subset: '[data-id]' and tag names.
  var wantDataId = selector === '[data-id]';
  var wantTag = /^[a-zA-Z]+$/.test(selector) ? selector.toLowerCase() : null;
  (function walk(node) {
    for (var i = 0; i < node.childNodes.length; i++) {
      var c = node.childNodes[i];
      if (c.nodeType !== 1) { continue; }
      if (wantDataId && c.hasAttribute('data-id')) { out.push(c); }
      else if (wantTag && c.tagName.toLowerCase() === wantTag) { out.push(c); }
      walk(c);
    }
  })(this);
  return out;
};
Element.prototype.querySelector = function (selector) {
  var all = this.querySelectorAll(selector);
  return all.length ? all[0] : null;
};

// ---- Text node ----
function TextNode(text) {
  this.nodeType = 3;
  this._text = String(text == null ? '' : text);
  this.parentNode = null;
  this.childNodes = [];
}
Object.defineProperty(TextNode.prototype, 'textContent', {
  get: function () { return this._text; },
  set: function (v) { this._text = String(v == null ? '' : v); }
});

// ---- Document ----
function ShimDocument() {
  this.documentElement = new Element('html', this);
  this.body = new Element('body', this);
  this.head = new Element('head', this);
  this.documentElement.appendChild(this.head);
  this.documentElement.appendChild(this.body);
  this._listeners = {};
}
ShimDocument.prototype.createElement = function (tag) {
  return new Element(tag, this, null);
};
ShimDocument.prototype.createElementNS = function (ns, tag) {
  return new Element(tag, this, ns);
};
ShimDocument.prototype.createTextNode = function (text) {
  return new TextNode(text);
};
ShimDocument.prototype.getElementById = function (id) {
  var found = null;
  (function walk(node) {
    if (found) { return; }
    for (var i = 0; i < node.childNodes.length; i++) {
      var c = node.childNodes[i];
      if (c.nodeType !== 1) { continue; }
      if (c.getAttribute && c.getAttribute('id') === id) { found = c; return; }
      walk(c);
    }
  })(this.documentElement);
  return found;
};
ShimDocument.prototype.querySelectorAll = function (sel) {
  return this.documentElement.querySelectorAll(sel);
};
ShimDocument.prototype.querySelector = function (sel) {
  return this.documentElement.querySelector(sel);
};
ShimDocument.prototype.addEventListener = function (type, fn) {
  if (!this._listeners[type]) { this._listeners[type] = []; }
  this._listeners[type].push(fn);
};
ShimDocument.prototype.removeEventListener = function () {};

// ---- Window ----
function ShimWindow(doc, opts) {
  opts = opts || {};
  this.document = doc;
  this.innerWidth = opts.width || 390;
  this.innerHeight = opts.height || 844;
  this.devicePixelRatio = 1;
  this._listeners = {};
  this.AudioContext = ShimAudioContext;
  this.webkitAudioContext = ShimAudioContext;
  this.GT = {};
}
ShimWindow.prototype.addEventListener = function (type, fn) {
  if (!this._listeners[type]) { this._listeners[type] = []; }
  this._listeners[type].push(fn);
};
ShimWindow.prototype.removeEventListener = function () {};
ShimWindow.prototype.dispatchEvent = function (evt) {
  var ls = (this._listeners[evt.type] || []).slice();
  for (var i = 0; i < ls.length; i++) { ls[i].call(this, evt); }
  return true;
};
ShimWindow.prototype.prompt = function (msg, def) { return def || ''; };
ShimWindow.prototype.matchMedia = function () {
  return { matches: false, addListener: function () {}, removeListener: function () {} };
};

// ---- AudioContext stub ----
// audio.js guards with try/catch and no-ops when WebAudio is missing. We still
// provide a minimal stub so a stray call never throws, but we deliberately
// DO NOT set the AudioContext so audio.available() returns false in the smoke
// test (keeps it a true no-op path). Kept here for completeness / future use.
function ShimAudioContext() {
  this.currentTime = 0;
  this.state = 'running';
  this.sampleRate = 44100;
  this.destination = {};
}
ShimAudioContext.prototype.createGain = function () {
  return { gain: { value: 0, setValueAtTime: noop, exponentialRampToValueAtTime: noop },
    connect: noop, disconnect: noop };
};
ShimAudioContext.prototype.createOscillator = function () {
  return { type: 'sine', frequency: { value: 0, setValueAtTime: noop },
    connect: noop, start: noop, stop: noop };
};
ShimAudioContext.prototype.createBuffer = function (ch, len) {
  var data = new Float32Array(len);
  return { getChannelData: function () { return data; } };
};
ShimAudioContext.prototype.createBufferSource = function () {
  return { buffer: null, connect: noop, start: noop, stop: noop };
};
ShimAudioContext.prototype.createBiquadFilter = function () {
  return { type: 'lowpass', frequency: { value: 0 }, connect: noop };
};
ShimAudioContext.prototype.resume = function () { this.state = 'running'; };
function noop() {}

// ---- install / uninstall ----
function install(target, opts) {
  target = target || globalThis;
  opts = opts || {};
  var doc = new ShimDocument();
  var win = new ShimWindow(doc, opts);
  // Cross-link, like a real browser.
  win.window = win;
  doc.defaultView = win;

  var saved = {
    document: target.document,
    window: target.window,
    navigator: target.navigator,
    AudioContext: target.AudioContext,
    webkitAudioContext: target.webkitAudioContext
  };
  var had = {
    document: Object.prototype.hasOwnProperty.call(target, 'document'),
    window: Object.prototype.hasOwnProperty.call(target, 'window'),
    navigator: Object.prototype.hasOwnProperty.call(target, 'navigator'),
    AudioContext: Object.prototype.hasOwnProperty.call(target, 'AudioContext'),
    webkitAudioContext: Object.prototype.hasOwnProperty.call(target, 'webkitAudioContext')
  };

  // Some globals (e.g. navigator in Node 22) are defined with only a getter,
  // so a plain assignment throws. Use defineProperty to force a writable,
  // configurable value we can later restore/delete.
  function forceSet(obj, key, value) {
    try {
      obj[key] = value;
      if (obj[key] === value) { return; }
    } catch (e) { /* fall through to defineProperty */ }
    try {
      Object.defineProperty(obj, key, {
        value: value, writable: true, configurable: true, enumerable: true
      });
    } catch (e2) { /* give up silently; shim degrades gracefully */ }
  }

  forceSet(target, 'document', doc);
  forceSet(target, 'window', win);
  forceSet(target, 'navigator', { userAgent: 'node-domshim', maxTouchPoints: 1 });
  // Intentionally leave AudioContext OFF the global so audio stays a no-op.

  return {
    document: doc,
    window: win,
    Element: Element,
    Event: ShimEvent,
    // Create and dispatch a pointer/touch event on a node.
    fireEvent: function (node, type, opts2) {
      var evt = new ShimEvent(type, opts2 || {});
      return node.dispatchEvent(evt);
    },
    uninstall: function () {
      ['document', 'window', 'navigator', 'AudioContext', 'webkitAudioContext'].forEach(function (k) {
        if (had[k]) { forceSet(target, k, saved[k]); }
        else { try { delete target[k]; } catch (e) { forceSet(target, k, undefined); } }
      });
    }
  };
}

module.exports = {
  install: install,
  Element: Element,
  ShimEvent: ShimEvent,
  ShimDocument: ShimDocument,
  ShimWindow: ShimWindow,
  ShimAudioContext: ShimAudioContext
};
