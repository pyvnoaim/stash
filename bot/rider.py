"""Rider: one paper bot, a whale score and the owner's own paper trades. Real Hyperliquid prices, simulated fills, no orders, no keys.

Three accounts of $100 each, so that none can flatter another:
bot    Rides trends. Enters when a 15-minute candle closes outside the five days before it and the price moved the same way over 30 days,
       with a stop 5 ATR away. Leaves when one closes beyond the opposite end of the 60 hours before it, at the stop, or after 10 days.
whale  Copies every new position over $100k of the 100 accounts that had earned most until a month ago, $10 each, closed after 4 hours.
       A test, not a signal: 32 such trades looked good in December 2026, which is too few to mean anything.
you    What the owner opens and closes on the Bot page, with up to 10 times its money; closed by force when too little of that is left.

python3 bot/rider.py          run (the `bot` service, from Stash's own image)
python3 bot/rider.py status   where it stands

It keeps everything in rider.db and writes page.json (all of it, when something changed) and live.json (prices and results, every
three seconds) beside it. The server hands both to the Bot page and puts the page's buttons into asks/. Standard library only.
"""
import heapq, json, logging, math, os, queue, sqlite3, sys, threading, time, urllib.request

DIR = os.environ.get('BOT_DIR') or os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
DB, ASKS = os.path.join(DIR, 'rider.db'), os.path.join(DIR, 'asks')
# Frozen 2026-12-28. Picked from 21 versions on 2021 to 2023, checked on 2024 to 2026: +0.47% a trade after costs, one in four won,
# worst drop 55%. A change is a new bot.
COINS = ('BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'ADA', 'LINK', 'AVAX', 'LTC')
ENTRY, EXIT, TREND, ATR, STOP_ATR = 480, 240, 2880, 14, 5
RISK, MAX_LEV, START = .005, 3, 100.
TAKER, COST = .00045, .0011           # the fee each way; what a round trip costs in all, for the size
YOUR_LEV = 10                         # the owner's own trades only; the most Hyperliquid gives on most of these coins
MIN_NOTIONAL = 10.                    # Hyperliquid refuses smaller orders
MIN, H, BAR = 60_000, 3_600_000, 900_000
MAX_HOLD = 960 * BAR
WHALES, BIG, COPY, COPY_FOR = 100, 100_000, 10., 4 * H
WHO = ('bot', 'you', 'whale')
log = logging.getLogger('rider')

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS trades (id INTEGER PRIMARY KEY, who TEXT, coin TEXT, side INTEGER, bar INTEGER, open_t INTEGER, entry REAL, sz REAL,
  stop REAL, fees REAL, funding REAL DEFAULT 0, fund_t INTEGER, seen INTEGER, close_t INTEGER, exit REAL, pnl REAL, why TEXT, UNIQUE (who, coin, bar));
CREATE UNIQUE INDEX IF NOT EXISTS one_open ON trades (who, coin) WHERE close_t IS NULL AND who != 'whale';
CREATE TABLE IF NOT EXISTS moves (id INTEGER PRIMARY KEY, t INTEGER, whale TEXT, past REAL, coin TEXT, side INTEGER, usd REAL, px REAL, trade INTEGER);
CREATE TABLE IF NOT EXISTS equity (who TEXT, t INTEGER, v REAL, PRIMARY KEY (who, t));
CREATE TABLE IF NOT EXISTS checks (coin TEXT, bar INTEGER, said TEXT, PRIMARY KEY (coin, bar));
"""


def hl(body):
    """Ask Hyperliquid's public info API."""
    for attempt in range(3):
        try:
            req = urllib.request.Request('https://api.hyperliquid.xyz/info', json.dumps(body).encode(), {'Content-Type': 'application/json'})
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.load(r)
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2)


def discord(msg):
    url = os.environ.get('DISCORD_WEBHOOK')
    if not url:
        return
    try:
        req = urllib.request.Request(url, json.dumps({'content': msg}).encode(), {'Content-Type': 'application/json', 'User-Agent': 'stash-bot'})
        urllib.request.urlopen(req, timeout=10).close()
    except Exception as e:
        log.warning('discord failed: %s', type(e).__name__)  # never the webhook's URL


def slippage(coin, usd=300):
    """What a market order of `usd` loses to the spread and the book, one way, as a fraction. 0.01% at least."""
    bids, asks = hl({'type': 'l2Book', 'coin': coin})['levels']
    mid, out = (float(bids[0]['px']) + float(asks[0]['px'])) / 2, []
    for side in (asks, bids):
        left, cost = usd, 0.
        for lv in side:
            take = min(left, float(lv['px']) * float(lv['sz']))
            cost += take * abs(float(lv['px']) - mid) / mid
            left -= take
            if left <= 0:
                break
        out.append(cost / usd if left <= 0 else .005)  # book too thin
    return max(.0001, sum(out) / 2)


def candles(coin, interval, step, start, now):
    rows = hl({'type': 'candleSnapshot', 'req': {'coin': coin, 'interval': interval, 'startTime': int(start), 'endTime': int(now)}})
    return [[r['t'], *(float(r[k]) for k in 'ohlc')] for r in rows if r['t'] + step <= now]


# ---------- the rule ----------

def levels(c):
    """What the candles before the last one say. c: [t, o, h, l, c], oldest first."""
    past, last = c[-ENTRY - 1:-1], c[-1]
    out = past[-EXIT:]
    tr = [max(b[2], a[4]) - min(b[3], a[4]) for a, b in zip(c[-ATR - 1:-1], c[-ATR:])]
    was = next((x[4] for x in c if x[0] >= last[0] - TREND * BAR), last[4])
    return dict(high=max(x[2] for x in past), low=min(x[3] for x in past), out_low=min(x[3] for x in out), out_high=max(x[2] for x in out),
                atr=sum(tr) / ATR, close=last[4], trend=(last[4] > was) - (last[4] < was))


def signal(v):
    """(side, whether the trend agrees)"""
    side = 1 if v['close'] > v['high'] else -1 if v['close'] < v['low'] else 0
    return side, side == v['trend']


def whole(c, end):
    """30 days of candles, none of the last five missing, the last one just closed: anything else is no basis for a trade."""
    near = c[-ENTRY - 1:]
    return len(near) > ENTRY and c[0][0] <= end - (TREND + 1) * BAR and c[-1][0] == end - BAR and all(b[0] - a[0] == BAR for a, b in zip(near, near[1:]))


def hours(c, n=120):
    """The last n hours of 15-minute candles as 1-hour ones, for the chart."""
    out = []
    for t, o, h, l, x in c[-n * 4:]:
        if out and out[-1][0] == t // H * H:
            b = out[-1]
            b[2], b[3], b[4] = max(b[2], h), min(b[3], l), x
        else:
            out.append([t // H * H, o, h, l, x])
    return out


# ---------- the whales ----------

def best(rows, n=WHALES):
    """The accounts worth following: over $1M, not market makers, by what they had earned until a month ago. The last month does not
    count, or whoever just got lucky would lead. rows: any iterable, so the 40 MB list is never held at once."""
    top = []
    for r in rows:
        w = {k: v for k, v in r['windowPerformances']}
        value, month, ever = float(r['accountValue']), w['month'], w['allTime']
        past = float(ever['pnl']) - float(month['pnl'])
        if value > 1e6 and 0 < float(month['vlm']) < 40 * value and past > 0:
            heapq.heappush(top, (past, r['ethAddress']))
            if len(top) > n:
                heapq.heappop(top)
    return {a: p for p, a in top}


def rows(stream, mark='"ethAddress"'):
    """The leaderboard's rows, read piece by piece: the whole of it does not fit the container's memory."""
    buf, read = '', json.JSONDecoder()
    for piece in iter(lambda: stream.read(1 << 16), b''):
        buf += piece.decode('ascii', 'replace')
        parts = buf.split(mark)
        for p in parts[1:-1]:
            yield read.raw_decode('{' + mark + p)[0]
        buf = mark + parts[-1] if len(parts) > 1 else parts[-1][-len(mark):]
    if buf.startswith(mark):
        yield read.raw_decode('{' + buf)[0]


def watch(q):
    """Its own thread: one whale after the other, all of them once a minute, so that a slow answer never holds up a stop."""
    whales, day = {}, None
    while True:
        try:
            if day != time.time() // 86400:
                req = urllib.request.Request('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard', headers={'User-Agent': 'stash-bot'})
                with urllib.request.urlopen(req, timeout=60) as r:
                    new = best(rows(r))
                if not new:
                    raise ValueError('nobody on the leaderboard')
                whales = new
                day = time.time() // 86400
                log.info('following %d whales', len(whales))
        except Exception as e:
            log.warning('leaderboard failed: %r', e)
            time.sleep(60 if whales else 300)
        for a, past in list(whales.items()):
            t = time.time()
            try:
                s = hl({'type': 'clearinghouseState', 'user': a})
                q.put((a, past, {p['position']['coin']: float(p['position']['szi']) for p in s['assetPositions'] if p['position']['coin'] in COINS}, int(t * 1000)))
            except Exception as e:
                log.warning('whale failed: %s', type(e).__name__)
            time.sleep(max(.1, 60 / len(whales) - (time.time() - t)))


class Whales:
    """What each held when last seen, and what it added since."""
    def __init__(self):
        self.held = {}

    def look(self, a, pos, now, px):
        """The new positions over BIG: [(coin, side, usd)]. The first look at an account, or one after a gap, only learns."""
        self.held = {k: h for k, h in self.held.items() if now - h[0] <= 10 * MIN}  # one that left the leaderboard is no longer counted
        old, self.held[a] = self.held.get(a), (now, base := {}, pos)
        out = []
        for c in COINS:
            sz = pos.get(c, 0.)
            if not old:
                base[c] = sz
                continue
            b = old[1].get(c, 0.)
            if b * sz < 0:
                b = 0.
            if abs(sz) <= abs(b):
                base[c] = sz
            elif (abs(sz) - abs(b)) * px[c] >= BIG:
                out.append((c, 1 if sz > 0 else -1, (abs(sz) - abs(b)) * px[c]))
                base[c] = sz
            else:
                base[c] = b  # adds up until it is big
        return out

    def lean(self, px):
        """{coin: [long, short]} in dollars, of all of them now."""
        out = {c: [0., 0.] for c in COINS}
        for _, _, pos in self.held.values():
            for c, sz in pos.items():
                out[c][sz < 0] += abs(sz) * px[c]
        return {c: [round(x) for x in v] for c, v in out.items()}


# ---------- the money ----------

class Book:
    def __init__(self, db):
        db.row_factory = sqlite3.Row
        db.executescript(SCHEMA)
        self.db, self.rev = db, int(time.time() * 1000)

    def get(self, k, d=None):
        r = self.db.execute('SELECT v FROM meta WHERE k=?', (k,)).fetchone()
        return json.loads(r[0]) if r else d

    def put(self, k, v):
        self.db.execute('INSERT OR REPLACE INTO meta VALUES (?, ?)', (k, json.dumps(v)))

    def open(self, who=None):
        return self.db.execute('SELECT * FROM trades WHERE close_t IS NULL AND (? IS NULL OR who=?) ORDER BY id', (who, who)).fetchall()

    def worth(self, p, px):
        """The open trade's result if it closed at px now, without the slippage."""
        return p['side'] * (px - p['entry']) * p['sz'] - p['fees'] - px * p['sz'] * TAKER + p['funding']

    def cash(self, who):
        return START + self.db.execute('SELECT coalesce(sum(pnl), 0) FROM trades WHERE who=? AND close_t IS NOT NULL', (who,)).fetchone()[0]

    def equity(self, who, px):
        return self.cash(who) + sum(self.worth(p, px[p['coin']]) for p in self.open(who))

    def used(self, who, px):
        return sum(p['sz'] * px[p['coin']] for p in self.open(who))

    def enter(self, who, coin, side, now, entry, sz, stop=None, bar=None):
        """The new trade's id, or None when there already is one."""
        r = self.db.execute('INSERT OR IGNORE INTO trades (who, coin, side, bar, open_t, entry, sz, stop, fees, fund_t, seen) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                            (who, coin, side, bar, now, entry, sz, stop, entry * sz * TAKER, now, now // MIN * MIN + MIN))
        self.rev += 1
        return r.lastrowid if r.rowcount else None

    def close(self, p, px, now, why):
        pnl = self.worth(p, px)
        if p['who'] == 'you' and len(self.open('you')) == 1:
            pnl = max(pnl, -self.cash('you'))  # a gap can cost more than there is: the money ends at 0, not under it
        self.db.execute('UPDATE trades SET close_t=?, exit=?, pnl=?, fees=fees+?, why=? WHERE id=? AND close_t IS NULL', (now, px, pnl, px * p['sz'] * TAKER, why, p['id']))
        self.rev += 1
        return pnl

    def touched(self, p, minutes, slip):
        """Whether the stop was touched in these candles, those of a restart included, and at what price it filled."""
        s = p['side']
        for t, o, h, l, c in minutes:
            if t < p['seen']:
                continue
            if s * (o - p['stop']) <= 0:
                return t, o * (1 - s * slip)
            if s * ((l if s > 0 else h) - p['stop']) <= 0:
                return t, p['stop'] * (1 - s * slip)

    def unpaid(self, now):
        """{coin: [(trade, up to when)]} with an hourly funding payment not booked yet. It is listed a moment after the hour, when a
        trade may have closed, so those of the last day count too."""
        out = {}
        for p in self.db.execute('SELECT * FROM trades WHERE close_t IS NULL OR close_t > ?', (now - 86_400_000,)):
            t = p['close_t'] or now
            if t // H > p['fund_t'] // H and now > t // H * H + 2 * MIN:
                out.setdefault(p['coin'], []).append((p, t))
        return out

    def paid(self, p, until, rates, px):
        """rates: [time, rate] of each payment. A long pays a positive rate, a short gets it."""
        # by the hour: it is stamped some milliseconds after it, and a stop found in a minute candle closes exactly on it
        mine = [(t, r) for t, r in rates if p['fund_t'] // H < t // H <= until // H]
        if mine:
            pay = p['side'] * p['sz'] * px * sum(r for _, r in mine)
            self.db.execute('UPDATE trades SET funding=funding-?, pnl=pnl-?, fund_t=? WHERE id=?', (pay, pay, mine[-1][0], p['id']))  # an open one's pnl is null and stays so

    def leave(self, p, v, now):
        """The reason to close the bot's trade at the end of a candle, or None."""
        if v['close'] < v['out_low'] if p['side'] > 0 else v['close'] > v['out_high']:
            return 'turned'
        return 'time' if now - p['open_t'] >= MAX_HOLD else None

    def size(self, usd, side, px, slip, szd, atr, room):
        """(entry, stop, size) for `usd`, never rounded up; size 0 when there is no room or it is too small."""
        entry = px * (1 + side * slip)
        sz = math.floor(max(0., min(usd, room)) / entry * 10 ** szd) / 10 ** szd
        return entry, entry - side * STOP_ATR * atr, sz if sz * entry >= MIN_NOTIONAL * .97 else 0.  # .97: $10 asked for may round down to a coin's step

    def risked(self, v, px, eq):
        """What the bot puts in, so that its stop loses RISK of the money, costs included."""
        return eq * RISK / (STOP_ATR * v['atr'] / px + COST) if eq > 0 else 0.

    def said(self, coin, bar, what):
        self.db.execute('INSERT OR REPLACE INTO checks VALUES (?, ?, ?)', (coin, bar, what))
        self.rev += 1


class Rider:
    def __init__(self, book, tell=lambda m: None):
        self.b, self.tell, self.c, self.szd, self.px, self.whales, self.answers, self.minute = book, tell, {}, {}, {}, Whales(), {}, 0
        self.funded, self.bad, self.keep = 0, {}, {}

    def out(self, p, px, t, why):
        pnl = self.b.close(p, px, t, why)
        self.b.db.commit()
        if p['who'] != 'whale':
            name = 'Rider' if p['who'] == 'bot' else 'You'
            self.tell(f"{name} closed {p['coin']} {'+' if pnl >= 0 else '-'}${abs(pnl):.2f} (paper), ${self.b.cash(p['who']):.2f} now")

    def fill(self, p, now, why):
        self.out(p, self.px[p['coin']] * (1 - p['side'] * slippage(p['coin'])), now, why)

    def guard(self, now):
        """The stops: by the price every look, by the minute candles once a minute, which also catch what happened while it was off."""
        minute, self.minute = now // MIN != self.minute, now // MIN
        for p in self.b.open():
            if p['stop'] is None:
                if now - p['open_t'] >= COPY_FOR:
                    self.fill(p, now, 'time')
                continue
            if minute:
                m = candles(p['coin'], '1m', 0, p['seen'], now)  # the running minute counts too
                hit = self.b.touched(p, m, slippage(p['coin'])) if m else None
                if hit:
                    self.out(p, hit[1], max(hit[0], p['open_t']), 'stop')
                    continue
                if m:
                    self.b.db.execute('UPDATE trades SET seen=? WHERE id=?', (m[-1][0], p['id']))
            if p['side'] * (self.px[p['coin']] - p['stop']) <= 0:
                self.fill(p, now, 'stop')
        self.liquidate(now)
        self.b.db.commit()

    def liquidate(self, now):
        """Like Hyperliquid with cross margin: the owner's trades all close when the money falls under what they need, half the margin
        at the coin's highest leverage. What is left after that stays."""
        # ponytail: by the live price only. A dip while it was off is left to the stops, and `ask` refuses a trade whose stop comes too late;
        # several trades falling together in that time are not caught, the minute candles of all of them would be needed for it
        mine = self.b.open('you')
        if not mine or self.b.equity('you', self.px) >= self.needs(mine):
            return
        fills = []
        for p in mine:  # every price first: an error halfway would leave the rest open
            try:
                slip = slippage(p['coin'])
            except Exception:
                slip = .0005
            fills.append((p, self.px[p['coin']] * (1 - p['side'] * slip)))
        for p, px in fills:
            self.out(p, px, now, 'liquidated')

    def needs(self, trades):
        return sum(p['sz'] * self.px[p['coin']] * self.keep.get(p['coin'], .05) for p in trades)

    def fund(self, now):
        if now // MIN == self.funded:
            return  # one that is never listed must not be asked for at every look
        self.funded = now // MIN
        for coin, due in self.b.unpaid(now).items():
            f = [(x['time'], float(x['fundingRate'])) for x in hl({'type': 'fundingHistory', 'coin': coin, 'startTime': min(p['fund_t'] for p, _ in due) + 1, 'endTime': now})]
            for p, until in due:
                self.b.paid(p, until, f, p['exit'] or self.px[coin])
            self.b.db.commit()

    def decide(self, now):
        """The bot's own trades, once a candle."""
        end, b = now // BAR * BAR, self.b
        if now - end < 5_000:
            return  # the candle is still being written
        for coin in COINS:
            done, have = b.get('done', {}), self.c.get(coin, [])
            if have and have[-1][0] == end - BAR:
                continue
            new = candles(coin, '15m', BAR, have[-1][0] + BAR if have else end - (TREND + 10) * BAR, now)
            c = (have + new)[-(TREND + 10):]
            if not whole(c, end):
                log.warning('%s: candles missing, trying again', coin)
                if have and now - have[-1][0] > 3 * BAR:
                    self.c.pop(coin)  # a hole does not close by itself: read all of it again
                continue
            self.c[coin] = c
            b.rev += 1
            if done.get(coin) == end:
                continue
            v, bar = levels(c), c[-1][0]
            p = next((p for p in b.open('bot') if p['coin'] == coin), None)
            why = p and b.leave(p, v, now)
            if why:
                self.fill(p, now, why)
                p = None
            (side, agrees), left = signal(v), b.get('left', {})
            if coin in left and left[coin] != side:
                del left[coin]
                b.put('left', left)
            if p:
                said = 'Holding'
            elif not side:
                said = 'No breakout'
            elif not agrees:
                said = 'Broke out against the 30-day trend, passed'
            elif b.get('paused'):
                said = 'Broke out, but the bot is paused'
            elif coin in left:
                said = 'You closed this one, waiting for a new breakout'
            else:
                eq, px = b.equity('bot', self.px), self.px[coin]
                entry, stop, sz = b.size(b.risked(v, px, eq), side, px, slippage(coin), self.szd[coin], v['atr'], eq * MAX_LEV - b.used('bot', self.px))
                said = 'Broke out, but no room or too small to trade'
                if sz and side * (px - stop) > 0 and b.enter('bot', coin, side, now, entry, sz, stop, bar):
                    said = 'Bought' if side > 0 else 'Sold short'
                    self.tell(f"Rider {said.lower()} {coin}, ${sz * entry:.0f} at {entry:.5g}, stop {stop:.5g} (paper)")
            b.said(coin, bar, said)
            b.put('done', {**done, coin: end})
            b.db.commit()
            log.info('%s %s', coin, said)

    def follow(self, a, past, pos, t, now):
        """One look at one whale: what it newly opened goes on the page and is copied."""
        for coin, side, usd in self.whales.look(a, pos, t, self.px):
            if self.b.db.execute('SELECT 1 FROM moves WHERE whale=? AND coin=? AND side=? AND t>?', (a, coin, side, now - 86_400_000)).fetchone():
                continue  # still building the same position
            px, eq = self.px[coin], self.b.equity('whale', self.px)
            try:
                slip = slippage(coin)
            except Exception:
                slip = .0005  # the move is seen only once, so it is not lost over a slow answer
            step = px * 10 ** -self.szd[coin]
            # up to the coin's next step: rounded down, a coin with a coarse one would never be copied
            entry, _, sz = self.b.size(math.ceil(COPY / step) * step * 1.001, side, px, slip, self.szd[coin], 0., eq * MAX_LEV - self.b.used('whale', self.px))
            trade = self.b.enter('whale', coin, side, now, entry, sz) if sz else None
            self.b.db.execute('INSERT INTO moves (t, whale, past, coin, side, usd, px, trade) VALUES (?,?,?,?,?,?,?,?)', (now, a, past, coin, side, usd, px, trade))
            self.b.rev += 1
            self.b.db.commit()
            log.info('whale %s %s $%.0f', 'long' if side > 0 else 'short', coin, usd)

    def ask(self, a, now):
        """One button of the page. Returns what went wrong, or None."""
        do = a.get('do')
        if now - a.get('t', 0) > MIN:
            return 'That took too long, nothing was done. Try again.'
        if do in ('pause', 'go'):
            self.b.put('paused', do == 'pause')
            self.b.rev += 1
        elif do == 'close':
            p = next((p for p in self.b.open() if p['id'] == a.get('id') and p['who'] != 'whale'), None)
            if not p:
                return 'That trade is already closed.'
            self.fill(p, now, 'you')
            if p['who'] == 'bot':
                self.b.put('left', {**self.b.get('left', {}), p['coin']: p['side']})
        elif do == 'open':
            coin, side, usd = a.get('coin'), a.get('side'), a.get('usd')
            if coin not in COINS or side not in (1, -1) or type(usd) not in (int, float) or not MIN_NOTIONAL <= usd <= 1e6:
                return 'That is not a trade.'
            if coin not in self.c:
                return 'Still loading prices. Try again in a minute.'
            if any(p['coin'] == coin for p in self.b.open('you')):
                return f'You already have {coin} open. Close it first.'
            room = self.b.equity('you', self.px) * YOUR_LEV - self.b.used('you', self.px)
            if usd > room:
                return f'Too much: ${max(0, room):.0f} is left, ten times your money with what is open.'
            entry, stop, sz = self.b.size(usd, side, self.px[coin], slippage(coin), self.szd[coin], levels(self.c[coin])['atr'], room)
            if not sz or stop <= 0:
                return 'Too small to trade.'
            left = self.b.equity('you', self.px) - sz * (abs(entry - stop) + 2 * TAKER * entry)
            if left < self.needs([*self.b.open('you'), dict(coin=coin, sz=sz)]):
                return f'{coin} moves too much for that: you would be liquidated before the stop. Take a smaller trade.'
            self.b.enter('you', coin, side, now, entry, sz, stop)
        else:
            return 'Unknown button.'
        self.b.db.commit()

    def asked(self, now):
        for f in sorted(os.listdir(ASKS)) if os.path.isdir(ASKS) else []:
            if not f.endswith('.json'):
                continue
            path, key = os.path.join(ASKS, f), f[:-5]
            try:
                with open(path) as x:
                    a = json.load(x)
            except (OSError, ValueError):
                a = None
            os.remove(path)  # before it is done: a crash must not do it twice
            try:
                wrong = self.ask(a, now) if isinstance(a, dict) else 'That did not arrive.'
            except Exception as e:
                self.b.db.rollback()
                log.warning('ask failed: %r', e)
                wrong = 'The bot could not get a price. Try again.'
            self.answers = dict([*self.answers.items(), (key, wrong)][-20:])

    def apart(self, work, *a):
        """What may fail without stopping the prices, the stops and the buttons. Said once when it goes on for 15 minutes."""
        name = work.__name__
        try:
            work(*a)
            self.bad.pop(name, None)
        except Exception as e:
            self.b.db.rollback()
            log.warning('%s failed: %r', name, e)
            since, told = self.bad.get(name, (time.time(), False))
            if time.time() - since > 900 and not told:
                self.tell(f'Rider has had no answer for 15 minutes ({name}). Its stops still work.')
                told = True
            self.bad[name] = since, told

    def tick(self, now):
        mids = {c: float(x) for c, x in hl({'type': 'allMids'}).items() if c in COINS}
        if set(mids) != set(COINS):
            raise ValueError('prices missing')
        self.px = mids
        self.guard(now)
        self.asked(now)
        self.apart(self.fund, now)
        self.apart(self.decide, now)
        day, hour = now // 86_400_000, now // H * H
        if self.b.get('day', [None])[0] != day:
            self.b.put('day', [day, {w: self.b.equity(w, mids) for w in WHO}])
            self.b.rev += 1
        if self.b.get('hour') != hour:
            self.b.db.executemany('INSERT OR REPLACE INTO equity VALUES (?, ?, ?)', [(w, hour, self.b.equity(w, mids)) for w in WHO])
            self.b.put('hour', hour)
            self.b.rev += 1
        self.b.db.commit()

    def live(self, now):
        """The small half of the page's data, every look."""
        return dict(rev=self.b.rev, beat=now, px=self.px, money={w: round(self.b.equity(w, self.px), 2) for w in WHO},
                    pnl={p['id']: round(self.b.worth(p, self.px[p['coin']]), 2) for p in self.b.open()}, answers=self.answers)

    def page(self):
        """The large half, when something changed."""
        db, b = self.b.db, self.b
        won = {r[0]: dict(n=r[1], won=r[2]) for r in db.execute('SELECT who, count(*), sum(pnl > 0) FROM trades WHERE close_t IS NOT NULL GROUP BY who')}
        cols = 'id, who, coin, side, open_t, entry, sz, stop, close_t, exit, pnl, why'
        done = [dict(r) for w in WHO for r in db.execute(f'SELECT {cols} FROM trades WHERE close_t IS NOT NULL AND who=? ORDER BY close_t DESC LIMIT 60', (w,))]
        avg = db.execute("SELECT avg(pnl / (entry * sz)) FROM trades WHERE who='whale' AND close_t IS NOT NULL").fetchone()[0]
        return dict(rev=b.rev, start=b.get('start'), begin=START, paused=bool(b.get('paused')), day=b.get('day', [0, {}])[1],
                    done={w: won.get(w, dict(n=0, won=0)) for w in WHO}, open=[{k: p[k] for k in cols.split(', ')[:8]} for p in b.open()], trades=done,
                    coins={c: dict(candles=hours(x), **levels(x + [[x[-1][0] + BAR] + [self.px[c]] * 4])) for c, x in self.c.items()},  # levels for the candle running now
                    checks=[dict(r) for r in db.execute('SELECT coin, bar, said FROM checks WHERE bar > ? ORDER BY bar DESC', ((db.execute('SELECT max(bar) FROM checks').fetchone()[0] or 0) - 1,))],
                    equity={w: [list(r) for r in db.execute('SELECT t, v FROM (SELECT t, v FROM equity WHERE who=? ORDER BY t DESC LIMIT 1440) ORDER BY t', (w,))] for w in WHO},
                    whales=dict(n=len(self.whales.held), lean=self.whales.lean(self.px), avg=avg, moves=[
                        dict(r, whale=r['whale'][:6] + '…' + r['whale'][-4:]) for r in db.execute(
                            'SELECT m.id, m.t, m.whale, m.past, m.coin, m.side, m.usd, m.px, m.trade, t.pnl / (t.entry * t.sz) AS made FROM moves m LEFT JOIN trades t ON t.id = m.trade ORDER BY m.id DESC LIMIT 40')]))


def write(name, data):
    """In one move, so the server never reads half of it."""
    path = os.path.join(DIR, name)
    with open(path + '.tmp', 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    os.replace(path + '.tmp', path)


def main():
    logging.basicConfig(format='%(asctime)s %(levelname)s %(message)s', level=logging.INFO)
    os.makedirs(ASKS, exist_ok=True)
    book = Book(sqlite3.connect(DB))
    if not book.get('start'):
        book.put('start', int(time.time() * 1000))
        book.db.commit()
    log.info('rider: $%.2f, %d open', book.cash('bot'), len(book.open()))
    r, q = Rider(book, discord), queue.Queue()
    threading.Thread(target=watch, args=(q,), daemon=True).start()
    rev, wrote, ok, told = None, 0, time.time(), False
    while True:
        t = time.time()
        try:
            if not r.szd:
                meta = [u for u in hl({'type': 'meta'})['universe'] if u['name'] in COINS]
                r.keep = {u['name']: .5 / u['maxLeverage'] for u in meta}
                r.szd = {u['name']: u['szDecimals'] for u in meta}
            r.tick(int(t * 1000))
            while not q.empty():
                r.apart(r.follow, *q.get(), int(time.time() * 1000))
            # the whales' lean moves without a new trade: once a minute is enough for it
            if rev != book.rev or t - wrote > 60:
                if t - wrote > 60:
                    book.rev += 1
                write('page.json', r.page())
                rev, wrote = book.rev, t
            write('live.json', r.live(int(time.time() * 1000)))
            if told:
                discord('Rider has prices again')
            ok, told = time.time(), False
        except Exception as e:
            book.db.rollback()
            log.warning('look failed: %r', e)
            if time.time() - ok > 900 and not told:
                discord('Rider has had no prices for 15 minutes, its stops are not being checked')
                told = True
            time.sleep(5)
        time.sleep(max(.2, 3 - (time.time() - t)))


if __name__ == '__main__':
    if sys.argv[1:] == ['status']:
        b = Book(sqlite3.connect(f'file:{DB}?mode=rw', uri=True))
        for w in WHO:
            n = b.db.execute('SELECT count(*), coalesce(sum(pnl > 0), 0) FROM trades WHERE who=? AND close_t IS NOT NULL', (w,)).fetchone()
            print(f'{w:6} ${b.cash(w):.2f} from ${START:.0f}, {n[0]} finished, {n[1]} won, {len(b.open(w))} open')
    else:
        main()
