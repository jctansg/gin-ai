/**
 * Gin AI — ten-card Gin Rummy in the browser.
 *
 * The first half of this module is the game: rules, an exact bitmask meld
 * search, scoring, state and rendering. The second half is the optional BYOK
 * model opponent and the shared page chrome (settings, share, language and
 * contact). Static UI copy comes from i18n.js; the built-in engine needs no
 * key, account or network.
 *
 * @module app
 */
import { t, applyStaticI18n, LANGS } from './i18n.js';

(function () {
  'use strict';

  var SUITS = ['♠', '♥', '♦', '♣'];
  var SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'];
  var SUIT_KEYS = ['spades', 'hearts', 'diamonds', 'clubs'];
  var WIN_AT = 100;

  /** @param {string} sel CSS selector @returns {Element|null} first match */
  function $(sel) { return document.querySelector(sel); }

  var el = {
    startScreen: $('#startScreen'),
    resultScreen: $('#resultScreen'),
    startBtn: $('#startBtn'),
    nextBtn: $('#nextBtn'),
    newBtn: $('#newBtn'),
    youScore: $('#youScore'),
    aiScore: $('#aiScore'),
    roundNo: $('#roundNo'),
    matchFill: $('#matchFill'),
    aiHand: $('#aiHand'),
    aiCount: $('#aiCount'),
    stockBtn: $('#stockBtn'),
    stockSlot: $('#stockSlot'),
    stockCount: $('#stockCount'),
    discardBtn: $('#discardBtn'),
    discardSlot: $('#discardSlot'),
    discardLabel: $('#discardLabel'),
    turnLine: $('#turnLine'),
    hand: $('#hand'),
    handCount: $('#handCount'),
    dwPreview: $('#dwPreview'),
    discardAction: $('#discardAction'),
    knockAction: $('#knockAction'),
    actionHint: $('#actionHint'),
    aiNote: $('#aiNote'),
    aiNoteText: $('#aiNoteText'),
    log: $('#log'),
    resKicker: $('#resKicker'),
    resTitle: $('#resTitle'),
    resBody: $('#resBody'),
    resHands: $('#resHands'),
    resScore: $('#resScore')
  };

  /* ================= cards & helpers ================= */

  function isRed(c) { return c.s === 1 || c.s === 2; }

  /** @param {number} r rank 1-13 @returns {string} A/J/Q/K or the number */
  function rankLabel(r) {
    return r === 1 ? 'A' : r === 11 ? 'J' : r === 12 ? 'Q' : r === 13 ? 'K' : String(r);
  }

  /** @param {number} r rank 1-13 @returns {string} localised rank name */
  function rankName(r) {
    return r === 1 ? t('rank.a') : r === 11 ? t('rank.j') : r === 12 ? t('rank.q') :
      r === 13 ? t('rank.k') : String(r);
  }

  /** @param {{r:number,s:number}} c card @returns {string} localised "rank of suit" */
  function cardName(c) {
    return rankName(c.r) + ' ' + t('suit.' + SUIT_KEYS[c.s]);
  }

  /** Show the model's read of a move, or a fallback note. */
  function setAiNote(thought, note) {
    var text = note || (thought ? '“' + thought + '” — ' + (modelName() || t('hud.ai')) : '');
    el.aiNote.hidden = !text;
    el.aiNoteText.textContent = text;
  }

  /** @param {number} r rank @returns {number} aces 1, faces 10, others face value */
  function cardPts(r) {
    return r === 1 ? 1 : r >= 10 ? 10 : r;
  }

  /** @param {Array} h cards @returns {Array} copy sorted by suit then rank */
  function sortHand(h) {
    return h.slice().sort(function (a, b) { return a.s - b.s || a.r - b.r; });
  }

  /** @param {Array} a cards @returns {Array} Fisher-Yates copy (input untouched) */
  function shuffle(a) {
    var out = a.slice();
    for (var i = out.length - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0;
      var t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return out;
  }

  var seq = 0;
  /** @returns {Array} 52 cards with unique ids used to track moves */
  function makeDeck() {
    var d = [];
    for (var s = 0; s < 4; s++) {
      for (var r = 1; r <= 13; r++) d.push({ id: ++seq, r: r, s: s });
    }
    return d;
  }

  /** @param {'you'|'ai'} who @param {number} id @returns {Object|null} card */
  function cardById(who, id) {
    var h = S.hands[who];
    for (var i = 0; i < h.length; i++) if (h[i].id === id) return h[i];
    return null;
  }

  /** Remove a card from a hand by id. @returns {Object|null} the removed card */
  function removeCard(who, id) {
    var h = S.hands[who];
    for (var i = 0; i < h.length; i++) {
      if (h[i].id === id) return h.splice(i, 1)[0];
    }
    return null;
  }

  /* ================= meld analysis =================
   * Find the set of disjoint melds with the lowest deadwood points.
   * With 11 cards or fewer, a memo over the card bitmask is exact.
   */

  /**
   * Find disjoint melds that minimise deadwood. Every candidate run or set is
   * turned into a bitmask over card positions, then a memoised recursion picks
   * the cheapest cover — exact for a hand of 11 cards or fewer (the largest
   * hand this game can hold). Tie-breaks keep the first cover found.
   * @param {Array} cards
   * @returns {{pts:number, melds:Array<Array>, dead:Array}}
   */
  function analyze(cards) {
    var n = cards.length;
    var raw = [];

    var byRank = {};
    for (var i = 0; i < n; i++) {
      var r = cards[i].r;
      (byRank[r] = byRank[r] || []).push(i);
    }
    Object.keys(byRank).forEach(function (key) {
      var idx = byRank[key];
      if (idx.length < 3) return;
      if (idx.length === 3) {
        raw.push(idx.slice());
      } else {
        // all four suits: one set of four, and four sets of three
        raw.push(idx.slice());
        for (var drop = 0; drop < 4; drop++) {
          raw.push(idx.filter(function (_, k) { return k !== drop; }));
        }
      }
    });

    for (var s = 0; s < 4; s++) {
      var byRankSuit = {};
      for (var k = 0; k < n; k++) {
        if (cards[k].s === s) byRankSuit[cards[k].r] = k;
      }
      for (var start = 1; start <= 11; start++) {
        var idxs = [];
        for (var len = 0; start + len <= 13; len++) {
          var rr = start + len;
          if (byRankSuit[rr] === undefined) break;
          idxs.push(byRankSuit[rr]);
          if (idxs.length >= 3) raw.push(idxs.slice());
        }
      }
    }

    // Deduplicate masks and drop melds that are not valid card sets.
    var seen = {};
    var melds = [];
    raw.forEach(function (idxs) {
      var mask = 0;
      for (var m = 0; m < idxs.length; m++) mask |= (1 << idxs[m]);
      if (seen[mask]) return;
      seen[mask] = true;
      melds.push({ mask: mask, idxs: idxs.slice() });
    });

    var memo = {};
    /** Cheapest cover of the card bits still set in mask. */
    function solve(mask) {
      if (!mask) return { pts: 0, melds: [] };
      if (memo[mask]) return memo[mask];
      var low = 0;
      while (!(mask & (1 << low))) low++;
      var rest = solve(mask & ~(1 << low));
      var best = { pts: rest.pts + cardPts(cards[low].r), melds: rest.melds };
      for (var m = 0; m < melds.length; m++) {
        var meld = melds[m];
        if (meld.idxs.indexOf(low) < 0) continue;
        if ((meld.mask & mask) !== meld.mask) continue;
        var tail = solve(mask & ~meld.mask);
        if (tail.pts < best.pts) {
          best = { pts: tail.pts, melds: [meld].concat(tail.melds) };
        }
      }
      memo[mask] = best;
      return best;
    }

    var found = solve((1 << n) - 1);
    var covered = 0;
    var groups = found.melds.map(function (m) {
      covered |= m.mask;
      return m.idxs.map(function (ix) { return cards[ix]; });
    });
    var dead = [];
    for (var d = 0; d < n; d++) {
      if (!(covered & (1 << d))) dead.push(cards[d]);
    }
    return { pts: found.pts, melds: groups, dead: dead };
  }

  /** @param {Array} meld @returns {boolean} true when every card has one rank */
  function sameRank(meld) {
    for (var i = 1; i < meld.length; i++) if (meld[i].r !== meld[0].r) return false;
    return true;
  }

  /** @param {Array} meld @param {Object} card @returns {boolean} extend a set or run by one card */
  function canLayOff(meld, card) {
    if (sameRank(meld)) {
      return meld.length < 4 && card.r === meld[0].r;
    }
    if (card.s !== meld[0].s) return false;
    var lo = 14, hi = 0;
    for (var i = 0; i < meld.length; i++) {
      lo = Math.min(lo, meld[i].r);
      hi = Math.max(hi, meld[i].r);
    }
    return card.r === lo - 1 || card.r === hi + 1;
  }

  /**
     * Add the defender's deadwood to the knocker's melds where possible. The
     * outer loop repeats because extending a run changes its endpoints, which
     * can make another card fit on a later pass.
     */
    function layOff(defDeadCards, knockerMelds) {
    var melds = knockerMelds.map(function (m) { return m.slice(); });
    var laid = {};
    var laidCards = [];
    var dead = defDeadCards.slice().sort(function (a, b) { return cardPts(b.r) - cardPts(a.r); });
    var changed = true;

    while (changed) {
      changed = false;
      for (var i = 0; i < dead.length; i++) {
        var card = dead[i];
        if (laid[card.id]) continue;
        for (var m = 0; m < melds.length; m++) {
          if (canLayOff(melds[m], card)) {
            melds[m].push(card);
            laid[card.id] = true;
            laidCards.push(card);
            changed = true;
            break;
          }
        }
      }
    }
    return { melds: melds, laid: laid, laidCards: laidCards };
  }

  /**
     * Gin scores 25 plus the defender's deadwood. An undercut (defender lower)
     * scores 10 plus the difference; otherwise the knocker takes the difference.
     */
    function scoreRound(kDead, dDead, gin) {
    if (gin) return { points: 25 + dDead, who: 'knocker' };
    if (dDead < kDead) return { points: 10 + (kDead - dDead), who: 'defender' };
    return { points: dDead - kDead, who: 'knocker' };
  }

  /* ================= AI ================= */

  function keepPotential(card, rest) {
    var p = 0;
    for (var i = 0; i < rest.length; i++) {
      var o = rest[i];
      if (o.r === card.r) p += 2;
      if (o.s === card.s && Math.abs(o.r - card.r) === 1) p += 1.2;
      else if (o.s === card.s && Math.abs(o.r - card.r) === 2) p += 0.4;
    }
    return p;
  }

  /** Choose the discard that minimises deadwood, using potential as a tie-break. */
  function aiPickDiscard(hand) {
    var best = null;
    for (var i = 0; i < hand.length; i++) {
      var card = hand[i];
      var rest = hand.filter(function (c) { return c.id !== card.id; });
      var ana = analyze(rest);
      var potential = keepPotential(card, rest);
      if (!best ||
          ana.pts < best.ana.pts ||
          (ana.pts === best.ana.pts && potential < best.potential)) {
        best = { card: card, ana: ana, potential: potential };
      }
    }
    return best;
  }

  /** Take the discard only when it improves deadwood by at least two points. */
  function aiShouldTake(hand, top) {
    if (!top) return false;
    var base = analyze(hand);
    var withTop = analyze(hand.concat([top]));
    if (withTop.pts === 0) return true;
    if (base.pts - withTop.pts < 2) return false;
    var pick = aiPickDiscard(hand.concat([top]));
    return pick.card.id !== top.id;
  }

  /** Knock thresholds: lower deadwood is safer later in the round or when behind. */
  function aiKnocks(dead, stockLeft, behind) {
    if (dead === 0) return true;
    if (dead <= 5) return true;
    if (dead <= 8 && stockLeft <= 14) return true;
    if (dead <= 10 && stockLeft <= 7) return true;
    if (dead <= 10 && behind >= 25 && stockLeft <= 16) return true;
    return false;
  }

  /* ================= state ================= */

  var S = null;
  var timers = [];

  /** Schedule a step and remember it so a new game can cancel pending steps. */
  function later(fn, ms) {
    var t = setTimeout(fn, ms);
    timers.push(t);
    return t;
  }

  /** Cancel every pending AI/result step. */
  function clearTimers() {
    for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
    timers = [];
  }

  /** Reset the match to 0-0 and deal the first round. */
  function newGame() {
    clearTimers();
    S = {
      scores: { you: 0, ai: 0 },
      round: 1,
      deck: [],
      discard: [],
      hands: { you: [], ai: [] },
      phase: 'idle',
      turn: 'you',
      selected: null,
      drawnId: null,
      result: null,
      matchOver: false,
      log: []
    };
    el.startScreen.hidden = true;
    el.resultScreen.hidden = true;
    dealRound();
    render();
  }

  /**
     * Deal ten cards each and turn one up. The starter alternates by round, as
     * in standard gin; an AI start is scheduled so the player can see the setup.
     */
    function dealRound() {
    var deck = shuffle(makeDeck());
    S.deck = deck;
    S.hands.you = deck.splice(0, 10);
    S.hands.ai = deck.splice(0, 10);
    S.discard = [deck.pop()];
    S.selected = null;
    S.drawnId = null;
    S.result = null;

    var first = S.round % 2 === 1 ? 'you' : 'ai';
    S.turn = first;
    S.phase = first === 'you' ? 'draw' : 'ai';
    S.log = [t(first === 'you' ? 'log.firstYou' : 'log.firstAi', { card: cardName(S.discard[0]) })];
    setAiNote('', '');

    if (first === 'you') {
      say(t('say.yourTurn', { card: cardName(S.discard[0]) }));
    } else {
      say(t('say.aiStarts'));
      later(aiDraw, 900);
    }
  }

  /** Advance to the next round, or restart the match once someone reaches 100. */
  function newRound() {
    if (!S) return;
    if (S.matchOver) { newGame(); return; }
    clearTimers();
    S.round++;
    el.resultScreen.hidden = true;
    dealRound();
    render();
  }

  /** Write the turn line. */
  function say(text) {
    el.turnLine.textContent = text;
  }

  /** Append a log entry, keeping only the last 30. */
  function log(text) {
    S.log.push(text);
    if (S.log.length > 30) S.log.shift();
    renderLog();
  }

  /* ================= human turn ================= */

  function humanDraw(source) {
    if (!S || S.phase !== 'draw' || S.turn !== 'you') return;
    if (source === 'discard' && !S.discard.length) return;
    if (source === 'stock' && !S.deck.length) { endRoundDraw(); return; }

    var card;
    if (source === 'stock') {
      card = S.deck.pop();
      log(t('log.youStock'));
    } else {
      card = S.discard.pop();
      log(t('log.youTook', { card: cardName(card) }));
    }
    S.hands.you.push(card);
    S.drawnId = card.id;
    S.selected = null;
    S.phase = 'discard';
    render();
    say(t('say.drew', { card: cardName(card) }));
  }

  /** Toggle selection of a card in the player's hand. */
  function selectCard(id) {
    if (!S || S.phase !== 'discard' || S.turn !== 'you') return;
    S.selected = S.selected === id ? null : id;
    render();
  }

  /** Discard the selected card; a knock is only allowed at 10 deadwood or less. */
  function humanDiscard(knock) {
    if (!S || S.phase !== 'discard' || S.turn !== 'you' || !S.selected) return;
    var card = cardById('you', S.selected);
    if (!card) return;

    var after = analyze(S.hands.you.filter(function (c) { return c.id !== card.id; }));
    if (knock && after.pts > 10) return;

    removeCard('you', card.id);
    S.discard.push(card);
    S.selected = null;
    S.drawnId = null;

    if (knock) {
      resolveKnock('you', card);
      return;
    }

    log(t('log.youDiscarded', { card: cardName(card) }));
    S.turn = 'ai';
    S.phase = 'ai';
    render();
    say(t('hint.thinking'));
    later(aiDraw, 700);
  }

  /* ================= AI turn ================= */

  function aiDraw() {
    if (!S || S.phase !== 'ai') return;
    if (!S.deck.length) { endRoundDraw(); return; }

    var top = S.discard[S.discard.length - 1];
    var take = aiShouldTake(S.hands.ai, top);
    var card;

    if (take) {
      card = S.discard.pop();
      S.hands.ai.push(card);
      log(t('log.aiTook', { card: cardName(card) }));
    } else {
      card = S.deck.pop();
      S.hands.ai.push(card);
      log(t('log.aiStock'));
    }
    S.drawnId = card.id;
    render();
    later(aiDiscard, 720);
  }

  /**
     * Ask the model for a discard when connected, otherwise play immediately.
     * The guard keeps a late reply from resolving after a new game or round.
     */
    function aiDiscard() {
    if (!S || S.phase !== 'ai') return;

    if (!modelReady()) {
      applyAiDiscard(null, null, '', '');
      return;
    }

    var st = S;
    say(t('hint.modelThinking', { model: modelName() }));
    askModelMove({
      hand: S.hands.ai.slice(),
      discardTop: S.discard[S.discard.length - 1],
      stockLeft: S.deck.length,
      scores: { you: S.scores.you, ai: S.scores.ai },
      round: S.round,
      suits: SUIT_NAMES
    }).then(function (mv) {
      if (S !== st || S.phase !== 'ai') return;
      var card = null;
      if (mv && mv.card) {
        card = S.hands.ai.filter(function (c) {
          return c.r === mv.card.r && c.s === mv.card.s;
        })[0] || null;
      }
      applyAiDiscard(card, !!(mv && mv.knock), (mv && mv.thought) || '', '');
    }).catch(function (err) {
      if (S !== st || S.phase !== 'ai') return;
      var detail = String((err && err.message) || err || '').slice(0, 160);
      applyAiDiscard(null, null, '', t('note.modelError', { detail: detail }));
    });
  }

  /**
   * Play the AI discard. `card` is a model pick, or null for the engine's own
   * pick. `knockWanted` is the model's call, or null to let the engine decide.
   */
  function applyAiDiscard(card, knockWanted, thought, note) {
    if (!S || S.phase !== 'ai') return;
    var pick = aiPickDiscard(S.hands.ai);
    var chosen = card || pick.card;
    var ana = analyze(S.hands.ai.filter(function (c) { return c.id !== chosen.id; }));
    removeCard('ai', chosen.id);
    S.discard.push(chosen);
    S.drawnId = null;
    log(t('log.aiDiscarded', { card: cardName(chosen) }));
    setAiNote(thought, note);

    var knock = ana.pts <= 10 &&
      (knockWanted === null ? aiKnocks(ana.pts, S.deck.length, S.scores.you - S.scores.ai) : knockWanted);

    if (knock) {
      render();
      later(function () { resolveKnock('ai', chosen); }, 620);
      return;
    }

    S.turn = 'you';
    S.phase = 'draw';
    render();

    if (!S.deck.length) {
      endRoundDraw();
      return;
    }
    say(t('say.yourTurn', { card: cardName(S.discard[S.discard.length - 1]) }));
  }

  /* ================= scoring ================= */

  function resolveKnock(knocker, knockCard) {
    if (!S) return;
    var defender = knocker === 'you' ? 'ai' : 'you';
    var kHand = S.hands[knocker];
    var dHand = S.hands[defender];
    var kAna = analyze(kHand);
    var dAna = analyze(dHand);
    var gin = kAna.pts === 0;

    var lay = gin
      ? { melds: kAna.melds, laid: {}, laidCards: [] }
      : layOff(dAna.dead, kAna.melds);

    var dDeadCards = dAna.dead.filter(function (c) { return !lay.laid[c.id]; });
    var dDead = 0;
    for (var i = 0; i < dDeadCards.length; i++) dDead += cardPts(dDeadCards[i].r);

    var sc = scoreRound(kAna.pts, dDead, gin);
    var who = sc.who === 'knocker' ? knocker : defender;
    if (sc.points > 0) S.scores[who] += sc.points;

    S.matchOver = S.scores.you >= WIN_AT || S.scores.ai >= WIN_AT;
    S.phase = 'over';
    S.result = {
      type: 'knock',
      knocker: knocker,
      defender: defender,
      gin: gin,
      kDead: kAna.pts,
      dDead: dDead,
      kMelds: lay.melds,
      kDeadCards: kAna.dead,
      dMelds: dAna.melds,
      dDeadCards: dDeadCards,
      laidCards: lay.laidCards,
      laid: lay.laid,
      points: sc.points,
      who: who,
      knockCard: knockCard
    };

    if (gin) log(t(knocker === 'you' ? 'log.ginYou' : 'log.ginAi'));
    else log(t(knocker === 'you' ? 'log.knockYou' : 'log.knockAi', { n: kAna.pts }));

    render();
    showResult();
  }

  /** Score a drawn round when the stock runs out after the AI's discard. */
  function endRoundDraw() {
    if (!S || S.phase === 'over') return;
    S.phase = 'over';
    S.result = { type: 'draw' };
    log(t('log.stockEmpty'));
    render();
    showResult();
  }

  /* ================= render ================= */

  function renderScore() {
    el.youScore.textContent = S.scores.you;
    el.aiScore.textContent = S.scores.ai;
    el.roundNo.textContent = t('hud.round', { n: S.round, win: WIN_AT });
    var lead = Math.max(S.scores.you, S.scores.ai);
    el.matchFill.style.width = Math.min(100, lead) + '%';
  }

  /** Render face-down cards for the AI and its count. */
  function renderAiHand() {
    var n = S.hands.ai.length;
    var html = '';
    for (var i = 0; i < n; i++) html += '<span class="back"></span>';
    el.aiHand.innerHTML = html;
    el.aiCount.textContent = t('count.cards', { n: n });
  }

  /** Render stock and discard piles from the current phase. */
  function renderPiles() {
    var top = S.discard.length ? S.discard[S.discard.length - 1] : null;
    if (top) {
      el.discardSlot.className = 'slot';
      el.discardSlot.innerHTML = '<span class="face' + (isRed(top) ? ' red' : '') + '">' +
        '<span class="r">' + rankLabel(top.r) + '</span><span class="s">' + SUITS[top.s] + '</span></span>';
      el.discardLabel.textContent = t('pile.discard');
      el.discardBtn.setAttribute('aria-label', t('pile.takeCard', { card: cardName(top) }));
    } else {
      el.discardSlot.className = 'slot empty';
      el.discardSlot.textContent = t('pile.none');
      el.discardLabel.textContent = t('pile.discard');
    }

    el.stockCount.textContent = S.deck.length;
    var draw = S.phase === 'draw' && S.turn === 'you';
    el.stockBtn.disabled = !draw || !S.deck.length;
    el.discardBtn.disabled = !draw || !top;
    el.stockBtn.classList.toggle('live', draw && S.deck.length > 0);
    el.discardBtn.classList.toggle('live', draw && !!top);
  }

  /** Render the player's sorted hand and mark the selected/drawn card. */
  function renderHand() {
    var cards = sortHand(S.hands.you);
    var canPick = S.phase === 'discard' && S.turn === 'you';
    var html = '';
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      var cls = 'handCard' + (isRed(c) ? ' red' : '') +
        (S.selected === c.id ? ' sel' : '') +
        (S.drawnId === c.id ? ' drawn' : '');
      html += '<button type="button" class="' + cls + '" data-id="' + c.id + '"' +
        (canPick ? '' : ' disabled') +
        ' aria-pressed="' + (S.selected === c.id) + '"' +
        ' aria-label="' + cardName(c) + '">' +
        '<span class="r">' + rankLabel(c.r) + '</span>' +
        '<span class="s">' + SUITS[c.s] + '</span></button>';
    }
    el.hand.innerHTML = html;
    el.handCount.textContent = t('count.cards', { n: cards.length });
  }

  /** Enable Discard/Knock from the selection and live deadwood preview. */
  function renderActions() {
    var selected = S.selected ? cardById('you', S.selected) : null;
    var dw = null;
    if (selected) {
      dw = analyze(S.hands.you.filter(function (c) { return c.id !== selected.id; })).pts;
    }
    var canAct = S.phase === 'discard' && S.turn === 'you' && !!selected;
    el.discardAction.disabled = !canAct;
    el.knockAction.disabled = !(canAct && dw <= 10);
    el.knockAction.textContent = selected
      ? (dw === 0 ? t('btn.gin') : dw <= 10 ? t('btn.knockN', { n: dw }) : t('btn.knock'))
      : t('btn.knock');
    el.dwPreview.textContent = selected ? t('hand.deadwood', { n: dw }) : t('hand.deadwoodNone');

    var hint;
    if (S.phase === 'ai') hint = modelReady() ? t('hint.modelThinking', { model: modelName() }) : t('hint.thinking');
    else if (S.phase === 'over') hint = t('hint.over');
    else if (S.phase === 'draw') hint = t('hint.drawFirst');
    else if (!selected) hint = t('hint.select');
    else if (dw === 0) hint = t('hint.gin');
    else if (dw <= 10) hint = t('hint.low', { n: dw });
    else hint = t('hint.high', { n: dw });
    el.actionHint.textContent = hint;
  }

  /** Show the last eight log entries. */
  function renderLog() {
    if (!S.log.length) {
      el.log.innerHTML = '<li class="logEmpty">' + t('log.empty') + '</li>';
      return;
    }
    var rows = S.log.slice(-8);
    el.log.innerHTML = rows.map(function (t) { return '<li>' + t + '</li>'; }).join('');
    el.log.scrollTop = el.log.scrollHeight;
  }

  /** Repaint every view from the current state. */
  function render() {
    if (!S) return;
    renderScore();
    renderAiHand();
    renderPiles();
    renderHand();
    renderActions();
    renderLog();
  }

  /* ================= result overlay ================= */

  function chip(card, cls) {
    return '<span class="chip' + (isRed(card) ? ' red' : '') + (cls ? ' ' + cls : '') + '">' +
      '<span>' + rankLabel(card.r) + '</span><i>' + SUITS[card.s] + '</i></span>';
  }

  /** Render meld groups, marking cards laid off by the defender. */
  function groupHtml(melds, laid) {
    var html = '';
    for (var i = 0; i < melds.length; i++) {
      html += '<span class="meld">';
      for (var k = 0; k < melds[i].length; k++) {
        var c = melds[i][k];
        html += chip(c, laid && laid[c.id] ? 'laid' : '');
      }
      html += '</span>';
    }
    return html;
  }

  /** Render one player's melds and deadwood on the result overlay. */
  function playerRow(label, melds, dead, laidList, note, laid) {
    var html = '<div class="resPlayer"><div class="resHead">' +
      '<span class="resWho">' + label + '</span>' +
      '<span class="resDw">' + note + '</span></div><div class="resCards">';
    html += groupHtml(melds, laid);
    for (var i = 0; i < dead.length; i++) html += chip(dead[i], 'dead');
    html += '</div>';
    if (laidList.length) {
      html += '<div class="resLaid">' + t('res.laidOff', { cards: laidList.map(cardName).join(', ') }) + '</div>';
    }
    return html + '</div>';
  }

  /** Explain the round in words and show both hands from the knocker's view. */
  function showResult() {
    var r = S.result;
    el.resultScreen.hidden = false;
    el.resHands.innerHTML = '';
    el.resScore.innerHTML = '';

    if (!r || r.type === 'draw') {
      el.resKicker.textContent = t('res.stockKicker', { n: S.round });
      el.resTitle.textContent = t('res.drawTitle');
      el.resBody.textContent = t('res.drawBody');
      el.resScore.innerHTML =
        '<div class="resTotal"><span>' + t('res.match') + '</span><b>' +
        t('res.matchLine', { you: S.scores.you, ai: S.scores.ai }) + '</b></div>';
      el.nextBtn.textContent = S.matchOver ? t('res.again') : t('res.next');
      el.nextBtn.focus();
      return;
    }

    var youKnocked = r.knocker === 'you';
    var undercut = r.who === r.defender && r.points > 0;
    var matchWon = S.matchOver;

    el.resKicker.textContent = t(r.gin ? 'res.ginKicker' : 'res.knockKicker', { n: S.round });
    if (undercut) el.resTitle.textContent = t('res.undercut');
    else if (r.gin) el.resTitle.textContent = t(youKnocked ? 'res.youGin' : 'res.aiGin');
    else el.resTitle.textContent = t(youKnocked ? 'res.youKnocked' : 'res.aiKnocked');

    var body = '';
    body += t(r.gin
      ? (youKnocked ? 'res.ginBodyYou' : 'res.ginBodyAi')
      : (youKnocked ? 'res.knockBodyYou' : 'res.knockBodyAi'), { n: r.kDead });
    body += ' ';
    body += t(r.defender === 'you' && !r.gin ? 'res.laidYou' :
             r.defender === 'ai' && !r.gin ? 'res.laidAi' :
             r.defender === 'you' ? 'res.finishedYou' : 'res.finishedAi',
             { n: r.laidCards.length, m: r.dDead });
    body += ' ';

    if (r.points === 0) {
      body += t('res.level');
    } else if (r.gin) {
      body += t(r.who === 'you' ? 'res.youGinScore' : 'res.aiGinScore', { d: r.dDead, p: r.points });
    } else if (undercut) {
      body += t(r.who === 'you' ? 'res.youUnder' : 'res.aiUnder', { n: r.kDead - r.dDead, p: r.points });
    } else {
      body += t(r.who === 'you' ? 'res.youScored' : 'res.aiScored', { n: r.dDead - r.kDead });
    }
    if (matchWon) {
      body += ' ' + t(S.scores.you >= WIN_AT ? 'res.matchYou' : 'res.matchAi', {
        you: S.scores.you, ai: S.scores.ai
      });
    }
    el.resBody.textContent = body;

    el.resHands.innerHTML =
      playerRow(t('hud.you'), r.knocker === 'you' ? r.kMelds : r.dMelds,
        r.knocker === 'you' ? r.kDeadCards : r.dDeadCards,
        r.knocker === 'you' ? [] : r.laidCards,
        t('res.deadwood', { n: r.knocker === 'you' ? r.kDead : r.dDead }), r.laid) +
      playerRow(t('hud.ai'), r.knocker === 'ai' ? r.kMelds : r.dMelds,
        r.knocker === 'ai' ? r.kDeadCards : r.dDeadCards,
        r.knocker === 'ai' ? [] : r.laidCards,
        t('res.deadwood', { n: r.knocker === 'ai' ? r.kDead : r.dDead }), r.laid);

    el.resScore.innerHTML =
      '<div class="resPts"><span>' + t('res.roundPts') + '</span><b>' +
      (r.points === 0 ? t('res.none')
        : t(r.who === 'you' ? 'res.youPlus' : 'res.aiPlus', { n: r.points })) + '</b></div>' +
      '<div class="resTotal"><span>' + t('res.match') + '</span><b>' +
      t('res.matchLine', { you: S.scores.you, ai: S.scores.ai }) + '</b></div>';

    el.nextBtn.textContent = S.matchOver ? t('res.again') : t('res.next');
    el.nextBtn.focus();
  }

  /* ================= wiring ================= */

  el.startBtn.onclick = newGame;
  el.newBtn.onclick = newGame;
  el.nextBtn.onclick = newRound;

  el.stockBtn.onclick = function () { humanDraw('stock'); };
  el.discardBtn.onclick = function () { humanDraw('discard'); };
  el.discardAction.onclick = function () { humanDiscard(false); };
  el.knockAction.onclick = function () { humanDiscard(true); };

  el.hand.addEventListener('click', function (ev) {
    var b = ev.target.closest ? ev.target.closest('.handCard') : null;
    if (b) selectCard(Number(b.dataset.id));
  });

  document.addEventListener('keydown', function (ev) {
    if (!el.startScreen.hidden) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        newGame();
      }
      return;
    }
    if (!el.resultScreen.hidden) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        newRound();
      }
      return;
    }
    if (!S || S.phase !== 'discard') return;
    if (ev.key === 'Enter' && S.selected) {
      ev.preventDefault();
      humanDiscard(false);
    }
    if ((ev.key === 'k' || ev.key === 'K') && S.selected) {
      ev.preventDefault();
      humanDiscard(true);
    }
  });

/**
 * Optional model opponent and page chrome for Gin AI (merged into app.js).
 *
 * The built-in engine plays every move unless the player connects an
 * OpenAI-compatible endpoint in AI settings. When a model is connected it
 * chooses each AI discard and whether to knock; the reply is checked against
 * the cards the AI actually holds, and any bad or failed reply falls back to
 * the engine. Settings, language menu, share and the contact sheet also
 * live here, below the game code.
 */


const LS_KEY = 'aikit.ginai';
const DEFAULT_CFG = {
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  temperature: 0.3
};

let CFG = Object.assign({}, DEFAULT_CFG);

/** Escape text inserted into innerHTML. */
function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* ================= configuration ================= */

function loadCfg() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { d = null; }
  if (d && d.cfg) CFG = Object.assign({}, DEFAULT_CFG, d.cfg);
  CFG.temperature = Number(CFG.temperature);
  if (!isFinite(CFG.temperature)) CFG.temperature = DEFAULT_CFG.temperature;
}

/** Persist the configuration in localStorage. */
function saveCfg() {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ cfg: CFG })); } catch (e) {}
}

/** True when a base URL and model are set and the key requirement is met. */
function modelReady() {
  if (!String(CFG.baseUrl || '').trim() || !String(CFG.model || '').trim()) return false;
  if (CFG.apiKey && CFG.apiKey.trim()) return true;
  return !/api\.openai\.com/i.test(CFG.baseUrl);
}

/** @returns {string} trimmed model id, or empty when unset. */
function modelName() {
  return String(CFG.model || '').trim();
}

/** Accept a base URL, a /vN root or a full chat/completions URL. */
function resolveEndpoint(raw) {
  let u = String(raw || '').trim().replace(/\s+/g, '');
  if (!u) return '';
  u = u.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(u)) return u;
  if (/\/v\d+[a-z0-9]*$/i.test(u)) return u + '/chat/completions';
  return u + '/v1/chat/completions';
}

/** Add a Bearer token only when the config has a key. */
function authHeaders(cfg) {
  const h = { 'Content-Type': 'application/json' };
  if (cfg.apiKey && cfg.apiKey.trim()) h.Authorization = 'Bearer ' + cfg.apiKey.trim();
  return h;
}

/** Turn fetch failures into short, localised messages. */
function describeFetchError(err) {
  if (err && err.name === 'AbortError') return t('err.timeout');
  if (err && err.status) return err.message;
  if (err instanceof TypeError) return t('err.cors');
  return (err && err.message) || t('err.generic');
}

/** @returns {string} error text capped for display. */
function shortError(err) {
  return String((err && err.message) || err || 'error').slice(0, 160);
}

/**
 * POST a chat-completions request with a 20s timeout and normalise the reply.
 * @param {Array} messages
 * @param {{temperature?:number,maxTokens?:number}} [opts]
 * @returns {Promise<string>} model text
 */
 async function chat(messages, opts) {
  opts = opts || {};
  const url = resolveEndpoint(CFG.baseUrl);
  if (!url) throw new Error(t('err.noEndpoint'));
  const body = {
    model: CFG.model,
    messages: messages,
    temperature: opts.temperature != null ? opts.temperature : Number(CFG.temperature),
    max_tokens: opts.maxTokens || 180,
    stream: false
  };
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 20000) : null;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: authHeaders(CFG),
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    });
  } catch (err) {
    if (timer) clearTimeout(timer);
    throw new Error(describeFetchError(err));
  }
  if (timer) clearTimeout(timer);
  if (!res.ok) {
    let detail = '';
    try {
      const txt = await res.text();
      try {
        const j = JSON.parse(txt);
        detail = (j && j.error && (j.error.message || j.error)) || j.message || '';
      } catch (e2) { detail = txt; }
    } catch (e3) {}
    const err = new Error(t('err.request', { n: res.status }) + (detail ? ': ' + String(detail).slice(0, 240) : ''));
    err.status = res.status;
    throw err;
  }
  let data;
  try { data = await res.json(); }
  catch (e4) { throw new Error(t('err.notJson')); }
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  let content = msg ? msg.content : '';
  if (Array.isArray(content)) {
    content = content.map(function (c) { return (c && (c.text || c.content)) || ''; }).join('');
  }
  content = String(content || '').trim();
  if (!content) throw new Error(t('err.emptyReply'));
  return content;
}

/* ================= model move ================= */

/** Card to a readable name the model can repeat, e.g. "Q of hearts". */
function cardText(card, suits) {
  const rank = card.r === 1 ? 'A' : card.r === 11 ? 'J' : card.r === 12 ? 'Q' : card.r === 13 ? 'K' : String(card.r);
  return rank + ' of ' + suits[card.s];
}

/** Read a rank and suit from a model reply. Returns null when unclear. */
function parseCard(x) {
  if (!x) return null;
  const s = String(x).trim();
  const rankM = s.match(/(?:^|[^0-9])(1[0-3]|[1-9]|[ajqk])(?![0-9])/i);
  if (!rankM) return null;
  const rankRaw = rankM[1].toUpperCase();
  const r = rankRaw === 'A' ? 1 : rankRaw === 'J' ? 11 : rankRaw === 'Q' ? 12 : rankRaw === 'K' ? 13 : Number(rankRaw);
  let suit = null;
  if (/spade|♠/i.test(s)) suit = 0;
  else if (/heart|♥/i.test(s)) suit = 1;
  else if (/diamond|♦/i.test(s)) suit = 2;
  else if (/club|♣/i.test(s)) suit = 3;
  else {
    const sm = s.match(/(?:^|\s)([shdc])(?:\s|$)/i);
    if (sm) suit = { s: 0, h: 1, d: 2, c: 3 }[sm[1].toLowerCase()];
    else {
      const nm = s.match(/(?:^|\s)([0-3])(?:\s|$)/);
      if (nm) suit = Number(nm[1]);
    }
  }
  if (suit == null) return null;
  return { r: r, s: suit };
}

/** Read a JSON (or plain-text) discard/knock reply from a model. */
function parseMove(raw) {
  const s = String(raw || '').replace(/```(?:json)?/gi, '').trim();
  let obj = null;
  const start = s.indexOf('{');
  if (start >= 0) {
    let depth = 0, end = -1;
    for (let i = start; i < s.length; i++) {
      if (s[i] === '{') depth++;
      else if (s[i] === '}') { depth--; if (!depth) { end = i; break; } }
    }
    if (end > start) { try { obj = JSON.parse(s.slice(start, end + 1)); } catch (e) { obj = null; } }
  }
  const out = { card: null, knock: false, thought: '' };
  if (obj) {
    const v = obj.discard != null ? obj.discard : obj.card != null ? obj.card : obj.play != null ? obj.play : obj.throw;
    out.card = parseCard(v);
    out.knock = obj.knock === true || obj.knock === 'true' || obj.knock === 1;
    out.thought = String(obj.thought || obj.reason || obj.why || '').slice(0, 160);
  }
  if (!out.card) out.card = parseCard(s);
  return out;
}

/**
 * Ask the connected model for the AI's discard.
 * @param {Object} view hand, discardTop, stockLeft, scores, suits
 * @returns {Promise<{card:{r:number,s:number}|null, knock:boolean, thought:string}>}
 */
 async function askModelMove(view) {
  const hand = view.hand.map(function (c) { return cardText(c, view.suits); }).join(', ');
  const top = view.discardTop ? cardText(view.discardTop, view.suits) : 'none';
  const prompt = [
    'You are the AI player in Gin Rummy. Ten-card gin, first to 100.',
    '',
    'Rules:',
    '- Each player holds ten cards. On a turn you draw one card, then discard one.',
    '- Runs of three or more in one suit and sets of three or four of a rank are melds. The rest is deadwood: aces 1, face cards 10.',
    '- You may knock when your deadwood after the discard is 10 or less. Gin means no deadwood at all.',
    '',
    'Your hand now has eleven cards: ' + hand + '.',
    'Top discard: ' + top + '.',
    'Cards left in the stock: ' + view.stockLeft + '.',
    'Score: you ' + view.scores.ai + ', human ' + view.scores.you + '.',
    'Round ' + view.round + '.',
    '',
    'Choose one card from your hand to discard, and say whether to knock on this hand.',
    'Only knock when your deadwood after the discard is 10 or less.',
    'Reply with one JSON object and nothing else: {"discard": "<rank> of <suit>", "knock": false, "thought": "<12 words at most>"}'
  ].join('\n');

  const content = await chat([
    { role: 'system', content: 'You are a precise Gin Rummy agent. Reply with JSON only.' },
    { role: 'user', content: prompt }
  ], { maxTokens: 160 });
  return parseMove(content);
}

/* ================= chrome: settings, share, language, contact ================= */

var aiEl = null;

/** Swap the connect button for the status pill once a model is ready. */
function syncAiLabels() {
  if (!aiEl) return;
  const ready = modelReady();
  aiEl.statusText.textContent = ready ? (modelName() || t('hud.ai')) : t('status.builtin');
  aiEl.statusPill.classList.toggle('on', ready);
  aiEl.statusPill.hidden = !ready;
  aiEl.settingsBtn.hidden = !ready;
  aiEl.connectBtn.hidden = ready;
}

/** Show a timed toast; repeat calls extend the same message. */
function toast(msg, ms) {
  aiEl.toast.textContent = msg;
  aiEl.toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { aiEl.toast.classList.remove('show'); }, ms || 2800);
}

/** Fill the settings form from CFG and open the sheet. */
function openSettings() {
  $('#cfgUrl').value = CFG.baseUrl || '';
  $('#cfgKey').value = CFG.apiKey || '';
  $('#cfgModel').value = CFG.model || '';
  $('#cfgTemp').value = String(CFG.temperature);
  $('#cfgTempVal').textContent = Number(CFG.temperature).toFixed(2);
  $('#cfgResolved').textContent = resolveEndpoint(CFG.baseUrl) || '—';
  $('#testResult').textContent = '';
  $('#testResult').className = 'testResult';
  $('#modelChips').hidden = true;
  $('#modelChips').innerHTML = '';
  $('#cfgKey').type = 'password';
  $('#toggleKey').textContent = t('btn.show');
  aiEl.settingsSheet.hidden = false;
  try { $('#cfgUrl').focus({ preventScroll: true }); } catch (e) {}
}

/** Hide the settings sheet. */
function closeSettings() {
  aiEl.settingsSheet.hidden = true;
}

/** Read the form into CFG, persist it and confirm with a toast. */
function saveSettings() {
  CFG = {
    baseUrl: $('#cfgUrl').value.trim() || DEFAULT_CFG.baseUrl,
    apiKey: $('#cfgKey').value,
    model: $('#cfgModel').value.trim() || DEFAULT_CFG.model,
    temperature: Number($('#cfgTemp').value)
  };
  saveCfg();
  syncAiLabels();
  closeSettings();
  toast(modelReady() ? t('set.savedModel', { model: CFG.model }) : t('set.savedBuiltin'));
}

/** Test the form's endpoint with a temporary CFG so saved settings stay untouched. */
async function testConnection() {
  const btn = $('#testConn'), out = $('#testResult');
  const cfg = {
    baseUrl: $('#cfgUrl').value.trim(),
    apiKey: $('#cfgKey').value,
    model: $('#cfgModel').value.trim(),
    temperature: 0.2
  };
  if (!cfg.baseUrl || !cfg.model) {
    out.textContent = t('set.testMissing');
    out.className = 'testResult bad';
    return;
  }
  const prev = CFG;
  CFG = cfg;
  btn.disabled = true;
  out.textContent = t('set.testing');
  out.className = 'testResult';
  try {
    await chat([{ role: 'user', content: 'Reply with the single word: ready' }], { maxTokens: 12, temperature: 0 });
    out.textContent = t('set.testOk');
    out.className = 'testResult ok';
  } catch (err) {
    out.textContent = describeFetchError(err);
    out.className = 'testResult bad';
  } finally {
    CFG = prev;
    btn.disabled = false;
  }
}

/** List models from the endpoint and offer them as chips. */
async function fetchModels() {
  const btn = $('#fetchModels'), box = $('#modelChips');
  const baseUrl = $('#cfgUrl').value.trim();
  if (!baseUrl) { toast(t('set.addUrl')); return; }
  const url = resolveEndpoint(baseUrl).replace(/\/chat\/completions$/i, '') + '/models';
  const cfg = { apiKey: $('#cfgKey').value };
  btn.disabled = true;
  try {
    const res = await fetch(url, { headers: authHeaders(cfg) });
    if (!res.ok) throw new Error(t('err.request', { n: res.status }));
    const data = await res.json();
    const ids = (data && data.data ? data.data : [])
      .map(function (m) { return m && m.id; })
      .filter(Boolean)
      .slice(0, 60);
    if (!ids.length) { toast(t('set.noModels')); return; }
    box.innerHTML = ids.map(function (id) {
      return '<button type="button" data-model="' + escHtml(id) + '">' + escHtml(id) + '</button>';
    }).join('');
    box.hidden = false;
    box.querySelectorAll('button').forEach(function (b) {
      b.onclick = function () { $('#cfgModel').value = b.dataset.model; };
    });
  } catch (err) {
    toast(describeFetchError(err));
  } finally {
    btn.disabled = false;
  }
}

/** Native share sheet when available, clipboard copy otherwise. */
async function sharePage() {
  try {
    if (navigator.share) await navigator.share({ title: document.title, text: t('brand.sub'), url: location.href });
    else { await navigator.clipboard.writeText(location.href); toast(t('nav.copied')); }
  } catch (e) { /* dismissed */ }
}

/** Highlight the active page in the language menu. */
function markLang() {
  const cur = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('#langMenu li').forEach(function (li) {
    li.setAttribute('aria-selected', li.dataset.value === cur ? 'true' : 'false');
  });
  const active = LANGS.filter(function (l) { return l.file === cur; })[0];
  if (active) {
    const full = $('#langFull'), code = $('#langCode');
    if (full) full.textContent = active.full;
    if (code) code.textContent = active.short;
  }
}

/** Wire the language selector: toggle, navigate and outside click. */
function wireLang() {
  const btn = $('#langBtn'), menu = $('#langMenu');
  if (!btn || !menu) return;
  markLang();
  btn.addEventListener('click', function (ev) {
    ev.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.querySelectorAll('#langMenu li').forEach(function (li) {
    li.addEventListener('click', function () { location.href = li.dataset.value; });
  });
  document.addEventListener('click', function (ev) {
    if (!menu.hidden && !btn.contains(ev.target) && !menu.contains(ev.target)) {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    }
  });
}

/** Wire the footer contact sheet and its form delivery. */
function wireContact() {
  const sheet = $('#contactSheet'), form = $('#contactForm');
  const status = $('#contactStatus'), send = $('#cfSend');
  if (!sheet || !form || !status) return;
  const close = function () { sheet.hidden = true; };
  document.querySelectorAll('[data-contact-open]').forEach(function (b) {
    b.addEventListener('click', function () {
      status.hidden = true; status.textContent = ''; status.className = 'cStatus';
      sheet.hidden = false;
      const n = $('#cfName'); if (n) n.focus();
    });
  });
  document.querySelectorAll('[data-close-contact]').forEach(function (b) {
    b.addEventListener('click', close);
  });
  form.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    /** Show validation or delivery feedback inside the contact sheet. */
    function note(msg, ok) {
      status.hidden = false; status.textContent = msg;
      status.className = 'cStatus ' + (ok ? 'ok' : 'err');
    }
    const name = $('#cfName').value.trim(), email = $('#cfEmail').value.trim();
    const message = $('#cfMessage').value.trim();
    if (!name) { note(t('contact.errName'), false); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { note(t('contact.errEmail'), false); return; }
    if (message.length < 10) { note(t('contact.errMessage'), false); return; }
    send.disabled = true;
    const label = send.querySelector('span'), old = label ? label.textContent : '';
    if (label) label.textContent = t('contact.sending');
    try {
      const body = new URLSearchParams({
        name: name, email: email, message: message,
        website: form.querySelector('[name="website"]').value || ''
      });
      const res = await fetch('https://jctansg.alwaysdata.net/contact/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: body
      });
      const data = await res.json().catch(function () { return {}; });
      if (res.ok && data.ok) { form.reset(); note(t('contact.success'), true); setTimeout(close, 2200); }
      else note(t('contact.error'), false);
    } catch (e) { note(t('contact.error'), false); }
    finally { send.disabled = false; if (label) label.textContent = old; }
  });
}

/** Wire every control that is not a game move. Call once, after the DOM is parsed. */
function initAiMerged() {
  aiEl = {
    statusPill: $('#statusPill'),
    statusText: $('#statusText'),
    connectBtn: $('#connectBtn'),
    settingsBtn: $('#settingsBtn'),
    settingsSheet: $('#settingsSheet'),
    toast: $('#toast')
  };

  applyStaticI18n();
  loadCfg();
  syncAiLabels();
  wireLang();
  wireContact();

  const shareBtn = $('#shareBtn'), footShare = $('#footShare');
  if (shareBtn) shareBtn.onclick = sharePage;
  if (footShare) footShare.onclick = sharePage;

  aiEl.connectBtn.onclick = openSettings;
  aiEl.settingsBtn.onclick = openSettings;
  aiEl.statusPill.onclick = openSettings;

  $('#settingsForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    saveSettings();
  });
  document.querySelectorAll('[data-close-settings]').forEach(function (b) {
    b.onclick = closeSettings;
  });
  $('#cfgTemp').oninput = function () {
    $('#cfgTempVal').textContent = Number($('#cfgTemp').value).toFixed(2);
  };
  $('#cfgUrl').oninput = function () {
    $('#cfgResolved').textContent = resolveEndpoint($('#cfgUrl').value) || '—';
  };
  $('#toggleKey').onclick = function () {
    const k = $('#cfgKey');
    k.type = k.type === 'password' ? 'text' : 'password';
    $('#toggleKey').textContent = k.type === 'password' ? t('btn.show') : t('btn.hide');
  };
  $('#testConn').onclick = testConnection;
  $('#fetchModels').onclick = fetchModels;

  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    if (aiEl.settingsSheet && !aiEl.settingsSheet.hidden) closeSettings();
    const c = $('#contactSheet');
    if (c && !c.hidden) c.hidden = true;
  });

  window.__GIN_AI = {
    settings: openSettings,
    ready: modelReady,
    get cfg() { return CFG; },
    shortError: shortError,
    noteKey: function (err) { return t('note.modelError', { detail: shortError(err) }); }
  };
}

  // Small hook for tests and curious players.
  window.__GIN = {
    start: newGame,
    next: newRound,
    select: selectCard,
    discard: humanDiscard,
    analyze: analyze,
    layOff: layOff,
    scoreRound: scoreRound,
    get state() { return S; }
  };

  initAiMerged();

  // Show the table behind the start overlay.
  S = {
    scores: { you: 0, ai: 0 },
    round: 1,
    deck: [],
    discard: [],
    hands: { you: [], ai: [] },
    phase: 'idle',
    turn: 'you',
    selected: null,
    drawnId: null,
    result: null,
    matchOver: false,
    log: []
  };
  var preview = shuffle(makeDeck());
  S.hands.you = preview.splice(0, 10);
  S.hands.ai = preview.splice(0, 10);
  S.discard = [preview.pop()];
  S.deck = preview;
  render();

})();
