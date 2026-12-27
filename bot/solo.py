"""Solo: one paper bot. Real Hyperliquid prices, simulated fills, no orders, no keys.

Breakout: enter when a 4h candle closes outside the range of the 120 before it, with a stop 3 ATR away. Leave when one
closes beyond the opposite end of the 60 before it, at the stop, or after 30 days. Few big winners pay for many small
losses, so a pause after a losing streak would only make it miss the winner: 14 losses in a row are normal here.

python3 bot/solo.py          run (the `bot` service, from Stash's own image)
python3 bot/solo.py status   where it stands

It keeps its money and trades in solo.db and writes page.json beside it, which the server hands to the Bot page.
Standard library only, so the image needs nothing but python3.
"""
import json, logging, math, os, sqlite3, sys, time, urllib.request

DIR = os.environ.get('BOT_DIR') or os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
DB, PAGE = os.path.join(DIR, 'solo.db'), os.path.join(DIR, 'page.json')
# Frozen 2026-12-27 after one test on 2017 to 2026, not tuned. A change is a new bot.
COINS = ('BTC', 'ETH', 'SOL')
ENTRY, EXIT, ATR, STOP_ATR, MAX_STOP = 120, 60, 14, 3, .12
MAX_HOLD = 30 * 86_400_000
RISK, MAX_LEV, START = .01, 3, 100.   # 1% of the money per trade, all positions together at most 3x the money
DAY_STOP = .03                        # no new trades for the rest of the UTC day after losing 3%
MAX_FUNDING = .0005                   # per 8 hours, paid by our side
CALM = .03                            # BTC moved more than this in the last hour: no entry
LATE = 15 * 60_000                    # a signal older than this is not taken, its price is gone
TAKER = .00045
MIN_NOTIONAL = 10.                    # Hyperliquid refuses smaller orders
MIN, H, BAR = 60_000, 3_600_000, 14_400_000
log = logging.getLogger('solo')

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS trades (id INTEGER PRIMARY KEY, coin TEXT, side INTEGER, bar INTEGER, open_t INTEGER, entry REAL, sz REAL, stop REAL,
  risk REAL, fees REAL, funding REAL DEFAULT 0, fund_t INTEGER, seen INTEGER, close_t INTEGER, exit REAL, pnl REAL, why TEXT, UNIQUE (coin, bar));
CREATE UNIQUE INDEX IF NOT EXISTS one_open ON trades (coin) WHERE close_t IS NULL;
CREATE TABLE IF NOT EXISTS equity (t INTEGER PRIMARY KEY, v REAL);
CREATE TABLE IF NOT EXISTS checks (coin TEXT, bar INTEGER, said TEXT, PRIMARY KEY (coin, bar));
"""


def hl(body):
    """Ask Hyperliquid's public info API."""
    for attempt in range(3):
        try:
            req = urllib.request.Request('https://api.hyperliquid.xyz/info', json.dumps(body).encode(), {'Content-Type': 'application/json'})
            with urllib.request.urlopen(req, timeout=15) as r:
                return json.load(r)
        except Exception:
            if attempt == 2:
                raise
            time.sleep(3)


def discord(msg):
    url = os.environ.get('DISCORD_WEBHOOK')
    if not url:
        return
    try:
        req = urllib.request.Request(url, json.dumps({'content': msg}).encode(), {'Content-Type': 'application/json', 'User-Agent': 'stash-bot'})
        urllib.request.urlopen(req, timeout=15).close()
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


def levels(c):
    """What the candles before the last one say. c: [t, o, h, l, c] of closed candles, oldest first."""
    past, last = c[:-1], c[-1]
    tr = [max(b[2], a[4]) - min(b[3], a[4]) for a, b in zip(c[-ATR - 1:-1], c[-ATR:])]
    return dict(high=max(x[2] for x in past[-ENTRY:]), low=min(x[3] for x in past[-ENTRY:]), out_low=min(x[3] for x in past[-EXIT:]),
                out_high=max(x[2] for x in past[-EXIT:]), atr=sum(tr) / ATR, close=last[4])


def signal(v):
    return 1 if v['close'] > v['high'] else -1 if v['close'] < v['low'] else 0


def whole(c, end):
    """Enough candles, none missing, the last one just closed: anything else is no basis for a trade."""
    return len(c) > ENTRY and c[-1][0] == end - BAR and all(b[0] - a[0] == BAR for a, b in zip(c, c[1:]))


class Solo:
    def __init__(self, db):
        db.row_factory = sqlite3.Row
        db.executescript(SCHEMA)
        self.db = db

    def get(self, k, d=None):
        r = self.db.execute('SELECT v FROM meta WHERE k=?', (k,)).fetchone()
        return json.loads(r[0]) if r else d

    def put(self, k, v):
        self.db.execute('INSERT OR REPLACE INTO meta VALUES (?, ?)', (k, json.dumps(v)))

    def open(self):
        return self.db.execute('SELECT * FROM trades WHERE close_t IS NULL ORDER BY id').fetchall()

    def worth(self, p, px):
        """The open trade's result if it closed at px now, without the slippage."""
        return p['side'] * (px - p['entry']) * p['sz'] - p['fees'] - px * p['sz'] * TAKER + p['funding']

    def cash(self):
        return START + self.db.execute('SELECT coalesce(sum(pnl), 0) FROM trades WHERE close_t IS NOT NULL').fetchone()[0]

    def equity(self, px):
        return self.cash() + sum(self.worth(p, px[p['coin']]) for p in self.open())

    def close(self, p, px, now, why):
        pnl = self.worth(p, px)
        self.db.execute('UPDATE trades SET close_t=?, exit=?, pnl=?, fees=fees+?, why=? WHERE id=? AND close_t IS NULL', (now, px, pnl, px * p['sz'] * TAKER, why, p['id']))
        return pnl

    def stopped(self, p, minutes, slip):
        """Whether the stop was touched in these candles, those of a restart included, and at what price it filled."""
        s = p['side']
        for t, o, h, l, c in minutes:
            if t < p['seen']:
                continue
            if s * (o - p['stop']) <= 0:
                return t, o * (1 - s * slip)
            if s * ((l if s > 0 else h) - p['stop']) <= 0:
                return t, p['stop'] * (1 - s * slip)
        return None

    def unpaid(self, now):
        """(trade, up to when) for each with an hourly funding payment not booked yet. It is listed a moment after the hour, when
        a trade may have closed, so those of the last day count too."""
        rows = self.db.execute('SELECT * FROM trades WHERE close_t IS NULL OR close_t > ?', (now - 86_400_000,)).fetchall()
        ends = [(p, p['close_t'] or now) for p in rows]
        return [(p, t) for p, t in ends if t // H > p['fund_t'] // H and now > t // H * H + 2 * MIN]

    def paid(self, p, rates, px):
        """rates: [time, rate] of each payment. A long pays a positive rate, a short gets it."""
        pay = p['side'] * p['sz'] * px * sum(r for _, r in rates)
        self.db.execute('UPDATE trades SET funding=funding-?, pnl=pnl-?, fund_t=? WHERE id=?', (pay, pay, rates[-1][0], p['id']))  # an open one's pnl is null and stays so

    def leave(self, p, v, now):
        """The reason to close this trade at the end of a candle, or None."""
        if v['close'] < v['out_low'] if p['side'] > 0 else v['close'] > v['out_high']:
            return 'turned'
        return 'time' if now - p['open_t'] >= MAX_HOLD else None

    def size(self, v, side, px, slip, szd, eq, used):
        """(entry, stop, size). A stop-out loses at most RISK, costs included."""
        entry, dist = px * (1 + side * slip), STOP_ATR * v['atr']
        worst = entry - side * (dist + entry * (2 * TAKER + slip))
        # the smaller of what the risk allows and the room the other trades leave, never rounded up
        sz = math.floor(min(eq * RISK / abs(entry - worst), max(0., eq * MAX_LEV - used) / entry) * 10 ** szd) / 10 ** szd if eq > 0 else 0.
        return entry, entry - side * dist, sz if sz * entry >= MIN_NOTIONAL else 0.

    def why_not(self, v, side, funding8h, btc_hour, eq, day_eq, late):
        """The first rule against an entry, in words for the page, or None."""
        if late > LATE:
            return 'The signal was too old'
        if eq <= day_eq * (1 - DAY_STOP):
            return 'Lost 3% today, no new trades until tomorrow'
        if STOP_ATR * v['atr'] / v['close'] > MAX_STOP:
            return 'The stop would be too far away'
        if side * funding8h > MAX_FUNDING:
            return 'Holding it would cost too much'
        if abs(btc_hour) > CALM:
            return 'Bitcoin is moving too fast'

    def enter(self, coin, side, bar, now, entry, stop, sz):
        self.db.execute('INSERT OR IGNORE INTO trades (coin, side, bar, open_t, entry, sz, stop, risk, fees, fund_t, seen) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                        (coin, side, bar, now, entry, sz, stop, abs(entry - stop) * sz, entry * sz * TAKER, now, now // MIN * MIN + MIN))

    def said(self, coin, bar, what):
        self.db.execute('INSERT OR REPLACE INTO checks VALUES (?, ?, ?)', (coin, bar, what))


def candles(coin, interval, step, start, now):
    rows = hl({'type': 'candleSnapshot', 'req': {'coin': coin, 'interval': interval, 'startTime': int(start), 'endTime': int(now)}})
    return [[r['t'], *(float(r[k]) for k in 'ohlc')] for r in rows if r['t'] + step <= now]


def tick(bot, now, szd, tell):
    """One look: stops first, then funding, then the candle that just closed."""
    mids = {c: float(x) for c, x in hl({'type': 'allMids'}).items() if c in COINS}
    if set(mids) != set(COINS):
        raise ValueError('prices missing')
    usd = lambda x: ('+' if x >= 0 else '-') + f'${abs(x):.2f}'

    def out(p, px, t, why):
        pnl = bot.close(p, px, t, why)
        bot.db.commit()
        tell(f"Solo closed {p['coin']} {usd(pnl)} ({ {'stop': 'hit its stop', 'turned': 'the move turned', 'time': '30 days are over'}[why] }), ${bot.cash():.2f} now")

    for p in bot.open():
        m = candles(p['coin'], '1m', 0, p['seen'], now)  # the running minute counts too
        hit = bot.stopped(p, m, slippage(p['coin'])) if m else None
        if hit:
            out(p, hit[1], max(hit[0], p['open_t']), 'stop')
            continue
        if m:
            bot.db.execute('UPDATE trades SET seen=? WHERE id=?', (m[-1][0], p['id']))
    bot.db.commit()
    for p, until in bot.unpaid(now):
        f = hl({'type': 'fundingHistory', 'coin': p['coin'], 'startTime': p['fund_t'] + 1, 'endTime': until})
        if f:
            bot.paid(p, [(x['time'], float(x['fundingRate'])) for x in f], p['exit'] or mids[p['coin']])
    bot.db.commit()

    eq, day = bot.equity(mids), now // 86_400_000
    if bot.get('day', [None])[0] != day:
        bot.put('day', [day, eq])
    day_eq = bot.get('day')[1]
    end = now // BAR * BAR
    done = bot.get('done', {})
    todo = [c for c in COINS if done.get(c) != end] if now - end > 20_000 else []
    if todo or not bot.get('candles'):
        btc = candles('BTC', '1h', H, now - 4 * H, now)
        btc_hour = btc[-1][4] / btc[-2][4] - 1
        ctx = hl({'type': 'metaAndAssetCtxs'})
        fund = {u['name']: float(c['funding']) * 8 for u, c in zip(ctx[0]['universe'], ctx[1])}
        seen = bot.get('candles', {})
        for coin in todo or COINS:
            c = candles(coin, '4h', BAR, end - (ENTRY + 10) * BAR, now)
            if not whole(c, end):
                log.warning('%s: candles missing, trying again', coin)
                continue
            seen[coin] = c
            v, bar = levels(c), c[-1][0]
            p = next((p for p in bot.open() if p['coin'] == coin), None)
            why = p and bot.leave(p, v, now)
            if why:
                out(p, mids[coin] * (1 - p['side'] * slippage(coin)), now, why)
                p = None
            side, said = signal(v), 'No breakout'
            if p:
                said = 'Holding'
            elif side:
                eq = bot.equity(mids)
                said = bot.why_not(v, side, fund[coin], btc_hour, eq, day_eq, now - end)
                if not said:
                    used = sum(q['sz'] * mids[q['coin']] for q in bot.open())
                    entry, stop, sz = bot.size(v, side, mids[coin], slippage(coin), szd[coin], eq, used)
                    said = 'No room, or too small to trade'
                    if sz:
                        bot.enter(coin, side, bar, now, entry, stop, sz)
                        said = 'Bought' if side > 0 else 'Sold short'
                        tell(f"Solo {'bought' if side > 0 else 'sold short'} {coin}, ${sz * entry:.0f} at {entry:.5g}, stop {stop:.5g}, risks ${abs(entry - stop) * sz:.2f} (paper)")
            bot.said(coin, bar, said)
            done[coin] = end
            bot.put('done', done)
            bot.put('candles', seen)
            bot.db.commit()
            log.info('%s %s', coin, said)
    bot.db.execute('INSERT OR REPLACE INTO equity VALUES (?, ?)', (now // H * H, bot.equity(mids)))
    bot.put('mids', mids)
    bot.put('beat', now)
    bot.db.commit()


def page(b):
    """What Stash's Bots page shows."""
    mids, c = b.get('mids', {}), b.get('candles', {})
    trades = [dict(r) for r in b.db.execute('SELECT * FROM trades WHERE close_t IS NOT NULL ORDER BY close_t DESC LIMIT 100')]
    n, won = b.db.execute('SELECT count(*), coalesce(sum(pnl > 0), 0) FROM trades WHERE close_t IS NOT NULL').fetchone()
    return dict(start=b.get('start'), beat=b.get('beat'), money=round(b.equity(mids), 2) if mids else START, cash=round(b.cash(), 2), begin=START,
                n=n, won=won, day=b.get('day', [0, START])[1], next=(b.get('beat') or 0) // BAR * BAR + BAR,
                open=[dict(p, now=mids[p['coin']], pnl=round(b.worth(p, mids[p['coin']]), 2)) for p in b.open()], trades=trades,
                coins={k: dict(px=mids[k], candles=x[-90:], **levels(x + [[0] + [mids[k]] * 4])) for k, x in c.items() if k in mids},  # levels for the candle running now
                checks=[dict(r) for r in b.db.execute('SELECT * FROM checks ORDER BY bar DESC, coin LIMIT 30')],
                equity=[list(r) for r in b.db.execute('SELECT t, v FROM (SELECT * FROM equity ORDER BY t DESC LIMIT 2160) ORDER BY t')])


def write(bot):
    """In one move, so the server never reads half a page."""
    with open(PAGE + '.tmp', 'w') as f:
        json.dump(page(bot), f, separators=(',', ':'))
    os.replace(PAGE + '.tmp', PAGE)


def main():
    logging.basicConfig(format='%(asctime)s %(levelname)s %(message)s', level=logging.INFO)
    os.makedirs(DIR, exist_ok=True)
    bot = Solo(sqlite3.connect(DB))
    if not bot.get('start'):
        bot.put('start', int(time.time() * 1000))
        bot.db.commit()
    log.info('solo: $%.2f, %d open', bot.cash(), len(bot.open()))
    szd, ok, told = None, time.time(), False
    while True:
        try:
            szd = szd or {u['name']: u['szDecimals'] for u in hl({'type': 'meta'})['universe'] if u['name'] in COINS}
            tick(bot, int(time.time() * 1000), szd, discord)
            write(bot)
            if told:
                discord('Solo has prices again')
            ok, told = time.time(), False
        except Exception as e:
            bot.db.rollback()
            log.warning('tick failed: %r', e)
            if time.time() - ok > 900 and not told:
                discord('Solo has had no prices for 15 minutes, its stops are not being checked')
                told = True
        time.sleep(20)


if __name__ == '__main__':
    if sys.argv[1:] == ['status']:
        s = page(Solo(sqlite3.connect(f'file:{DB}?mode=rw', uri=True)))
        print(f"${s['money']} from ${s['begin']:.0f}, {s['n']} trades, {s['won']} won, {len(s['open'])} open")
    else:
        main()
