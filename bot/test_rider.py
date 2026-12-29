"""Rider's rules and its money. Run: python3 bot/test_rider.py"""
import io, json, os, sqlite3, tempfile
import rider as R

B, H, T0 = R.BAR, R.H, 100_000 * R.H
PX = {c: 100. for c in R.COINS}
R.slippage = lambda coin, usd=300: 0.
R.log.disabled = True


def flat(n=2891, px=100., last=None, first=None):
    c = [[T0 + (i - n) * B, px, px + .25, px - .25, px] for i in range(n)]
    if first:
        c[:n - 500] = [[b[0], first, first + .25, first - .25, first] for b in c[:n - 500]]
    if last:
        c[-1] = [c[-1][0], px, max(px, last) + .5, min(px, last) - .5, last]
    return c


def rider(**px):
    r = R.Rider(R.Book(sqlite3.connect(':memory:')))
    r.px, r.szd = {**PX, **px}, {c: 5 for c in R.COINS}
    return r


def test_signal_needs_a_close_outside_and_the_trend():
    assert R.signal(R.levels(flat()))[0] == 0
    assert R.signal(R.levels(flat(last=100.25)))[0] == 0  # at the high is not above it
    assert R.signal(R.levels(flat(last=100.3, first=90.))) == (1, True)
    assert R.signal(R.levels(flat(last=100.3, first=120.))) == (1, False)
    assert R.signal(R.levels(flat(last=99.7, first=120.))) == (-1, True)


def test_the_windows_are_five_days_and_sixty_hours():
    c = flat()
    c[-482][2], c[-481][2], c[-241][3] = 300., 200., 50.   # one too old, the oldest that counts, the oldest for the way out
    v = R.levels(c)
    assert v['high'] == 200 and v['out_low'] == 50 and v['out_high'] == 100.25 and v['atr'] == .5


def test_missing_or_late_candles_are_refused():
    c = flat()
    assert R.whole(c, T0) and not R.whole(c, T0 + B) and not R.whole(c[:2700] + c[2701:], T0) and not R.whole(c[-600:], T0)
    assert R.whole(c[:900] + c[901:], T0)  # one gone three weeks ago changes nothing


def test_a_stop_out_loses_half_a_percent_with_costs():
    r, v = rider(), R.levels(flat(last=102.))
    for side in (1, -1):
        r.b.db.execute('DELETE FROM trades')
        entry, stop, sz = r.b.size(r.b.risked(v, 102., 100.), side, 102., .0001, 5, v['atr'], 300.)
        r.b.enter('bot', 'BTC', side, T0, entry, sz, stop)
        loss = r.b.close(r.b.open()[0], stop * (1 - side * .0001), T0 + B, 'stop')
        assert -.505 <= loss <= -.48, loss


def test_size_never_goes_over_the_room_and_refuses_the_tiny():
    b = rider().b
    e, _, sz = b.size(500., 1, 100., 0., 5, 2., 120.)
    assert e * sz <= 120
    assert b.size(500., 1, 100., 0., 5, 2., 5.)[2] == 0 and b.size(5., 1, 100., 0., 5, 2., 300.)[2] == 0 and b.size(50., 1, 100., 0., 5, 2., -3.)[2] == 0
    assert b.risked(dict(atr=2.), 100., -5.) == 0


def test_stop_touch_gap_and_restart():
    b = rider().b
    b.enter('bot', 'BTC', 1, T0, 100., 1., 97.)
    p = b.open()[0]
    m = lambda i, o, h, l: [p['seen'] + i * R.MIN, o, h, l, o]
    assert b.touched(p, [m(0, 100, 101, 97.1)], 0) is None
    assert b.touched(p, [m(0, 100, 101, 98), m(1, 98, 99, 96), m(2, 99, 105, 99)], 0)[1] == 97  # came back since, still a stop
    assert b.touched(p, [m(0, 95, 96, 94)], 0)[1] == 95  # opened beyond it: the worse price
    assert b.touched(p, [m(-1, 90, 91, 89)], 0) is None  # before the entry


def test_the_live_price_stops_a_trade_and_whales_end_by_time():
    r = rider()
    r.minute = T0 // R.MIN  # no minute candles to ask for
    r.b.enter('bot', 'BTC', 1, T0, 100., 1., 97.)
    r.b.enter('whale', 'BTC', 1, T0, 100., .1)
    r.guard(T0 + 1000)
    assert len(r.b.open()) == 2
    r.px['BTC'] = 96.
    r.guard(T0 + 2000)
    assert [p['who'] for p in r.b.open()] == ['whale'] and r.b.cash('bot') < 96
    r.minute = (T0 + R.COPY_FOR) // R.MIN
    r.guard(T0 + R.COPY_FOR)
    assert not r.b.open() and r.b.cash('you') == 100


def test_funding_is_paid_once_the_last_hour_too():
    b = rider().b
    b.enter('bot', 'BTC', 1, T0, 100., 1., 97.)  # opened on the hour
    b.enter('you', 'BTC', -1, T0 + H + R.MIN, 100., 1., 103.)
    assert not b.unpaid(T0 + H + R.MIN)  # not before it is listed
    p = b.open('bot')[0]
    before = b.close(p, 100., T0 + H + 25_000, 'turned')
    (q, until), = b.unpaid(T0 + H + 3 * R.MIN)['BTC']
    b.paid(q, until, [(T0, .5), (T0 + H, .001), (T0 + 2 * H, .5)], 100.)
    assert abs(b.cash('bot') - 100 - (before - .1)) < 1e-9 and not b.unpaid(T0 + H + 3 * R.MIN)
    y, until = b.unpaid(T0 + 2 * H + 3 * R.MIN)['BTC'][0]
    b.paid(y, until, [(T0 + H, .5), (T0 + 2 * H, .001)], 100.)
    b.enter('bot', 'ETH', 1, T0 + H + 20 * R.MIN, 100., 1., 97.)
    e = b.open('bot')[0]
    b.close(e, 97., T0 + 2 * H, 'stop')  # a minute candle dates it on the hour, the payment comes 76 ms later
    (e, until), = b.unpaid(T0 + 2 * H + 3 * R.MIN)['ETH']
    b.paid(e, until, [(T0 + 2 * H + 76, .001)], 100.)
    assert 'ETH' not in b.unpaid(T0 + 2 * H + 3 * R.MIN)
    y = b.open('you')[0]
    assert y['pnl'] is None and abs(y['funding'] - .1) < 1e-9  # a short gets it, an open one stays open


def test_funding_is_asked_for_once_a_minute():
    r, asked = rider(), []
    r.b.enter('bot', 'BTC', 1, T0, 100., 1., 97.)
    R.hl = lambda body: asked.append(body) or []  # never listed
    for s in range(0, 120, 3):
        r.fund(T0 + H + 5 * R.MIN + s * 1000)
    assert len(asked) == 2


def decide(r, c, end=T0):
    """One candle for BTC, the other coins quiet."""
    R.candles = lambda coin, i, step, start, now: [[b[0] + end - T0, *b[1:]] for b in (c if coin == 'BTC' else flat())]
    r.c, r.px['BTC'] = {}, c[-1][4]
    r.decide(end + 10_000)
    return r.b.db.execute("SELECT said FROM checks WHERE coin='BTC' ORDER BY bar DESC").fetchone()[0]


def test_decides_once_a_candle_and_only_with_the_trend():
    up, r = flat(last=102., first=90.), rider()
    assert decide(r, up) == 'Bought' and len(r.b.open('bot')) == 1
    r.b.db.execute('DELETE FROM trades')
    decide(r, up)
    assert not r.b.open('bot')  # the same candle after a restart
    assert decide(rider(), flat(last=102., first=120.)).startswith('Broke out against')
    r = rider()
    assert r.ask(dict(do='pause', t=T0), T0) is None and 'paused' in decide(r, up)
    assert r.ask(dict(do='go', t=T0), T0) is None and decide(r, up, T0 + B) == 'Bought'


def test_a_trade_you_closed_waits_for_a_new_breakout():
    up, r = flat(last=102., first=90.), rider()
    decide(r, up)
    assert r.ask(dict(do='close', id=r.b.open()[0]['id'], t=T0), T0) is None and not r.b.open()
    assert decide(r, up, T0 + B).startswith('You closed')
    assert decide(r, flat(first=90.), T0 + 2 * B) == 'No breakout'
    assert decide(r, up, T0 + 3 * B) == 'Bought'


def test_your_buttons_refuse_what_is_not_a_trade():
    r = rider()
    ask = lambda **k: r.ask({**dict(do='open', coin='BTC', side=1, usd=50, t=T0), **k}, T0)
    assert 'loading' in ask()
    r.c['BTC'] = flat()
    for bad in (dict(coin='PEPE'), dict(side=2), dict(usd='50'), dict(usd=5), dict(usd=True), dict(usd=float('nan')), dict(do='sell')):
        assert ask(**bad), bad
    assert 'too long' in ask(t=T0 - 2 * R.MIN) and 'Too much' in ask(usd=1001) and not r.b.open()
    assert ask() is None and r.b.open('you')[0]['stop'] == 97.5 and 'already' in ask()
    r.b.enter('whale', 'BTC', 1, T0, 100., .1)
    assert 'already closed' in ask(do='close', id=r.b.open('whale')[0]['id'])  # the score is not for touching


def test_your_leverage_is_liquidated_and_riders_is_not():
    r = rider()
    r.c['BTC'], r.minute = flat(), T0 // R.MIN
    assert r.ask(dict(do='open', coin='BTC', side=1, usd=1000, t=T0), T0) is None
    r.b.db.execute('UPDATE trades SET stop=1')  # far away, so only the money can end it
    r.b.enter('bot', 'BTC', 1, T0, 100., 1., 1.)
    r.px['BTC'] = 96.
    r.guard(T0 + 1000)
    assert len(r.b.open()) == 2
    r.keep['BTC'], r.px['BTC'] = .0125, 94.  # a coin that allows 40 times needs less left
    r.guard(T0 + 2000)
    assert len(r.b.open()) == 2
    r.keep = {}
    r.guard(T0 + 3000)
    assert [p['who'] for p in r.b.open()] == ['bot'] and 38 < r.b.cash('you') < 40
    assert r.b.db.execute("SELECT why FROM trades WHERE who='you'").fetchone()[0] == 'liquidated'


def test_a_liquidation_closes_all_even_without_an_answer():
    r, was = rider(), R.slippage
    r.minute = T0 // R.MIN
    for coin in ('BTC', 'ETH'):
        r.b.enter('you', coin, 1, T0, 100., 4.5, 1.)
    r.px.update(BTC=93., ETH=93.)
    def down(coin, usd=300):
        if coin == 'ETH':
            raise OSError
        return 0.
    R.slippage = down
    try:
        r.guard(T0 + 1000)
    finally:
        R.slippage = was
    assert not r.b.open('you')


def test_your_money_never_goes_under_zero():
    b = rider().b
    b.enter('you', 'BTC', 1, T0, 100., 9.9, 97.)
    b.close(b.open()[0], 80., T0 + B, 'stop')
    assert b.cash('you') == 0


def test_a_stop_behind_the_liquidation_is_refused():
    r = rider()
    r.c['BTC'] = [[t, o, o + 1, o - 1, c] for t, o, _, _, c in flat()]  # the stop is 10% away
    ask = lambda usd: r.ask(dict(do='open', coin='BTC', side=1, usd=usd, t=T0), T0)
    assert 'before the stop' in ask(990) and not r.b.open()
    assert ask(500) is None


def test_an_ask_is_done_once_and_answered():
    r = rider()
    with tempfile.TemporaryDirectory() as d:
        R.ASKS = d
        for name, text in (('a.json', json.dumps(dict(do='pause', t=T0))), ('b.json', '{'), ('c.json', '[]'), ('d.tmp', '{}')):
            with open(os.path.join(d, name), 'w') as f:
                f.write(text)
        r.asked(T0)
        assert os.listdir(d) == ['d.tmp'] and r.answers['a'] is None and r.answers['b'] and r.answers['c'] and r.b.get('paused')


def test_a_whale_counts_when_it_adds_over_100k():
    w = R.Whales()
    look = lambda t, **pos: w.look('0x1', pos, T0 + t * R.MIN, PX)
    assert look(0, BTC=5000.) == []                 # what it already held is not news
    assert look(1, BTC=5500.) == []                 # $50k more
    assert look(2, BTC=6001.) == [('BTC', 1, 100_100.)]  # adds up
    assert look(3, BTC=3000.) == [] and look(4, BTC=3900.) == []
    assert look(5, BTC=-1200.) == [('BTC', -1, 120_000.)]
    assert look(30, ETH=9000.) == []                # a gap: only learns again
    assert w.lean(PX)['ETH'] == [900_000, 0]
    w.look('0x2', {}, T0 + 60 * R.MIN, PX)
    assert list(w.held) == ['0x2']                  # one that left the leaderboard is not counted for ever


def test_a_whale_is_copied_once_a_day_and_scored():
    r = rider()
    for i, sz in enumerate((0., 2000., 4000.)):
        r.follow('0x1234567890', 5e6, {'BTC': sz}, T0 + i * R.MIN, T0 + i * R.MIN)
    assert len(r.b.open('whale')) == 1 and abs(r.b.used('whale', r.px) - 10) < .3
    r.fill(r.b.open('whale')[0], T0 + H, 'time')
    s = r.page()['whales']
    assert s['avg'] < 0 and s['moves'][0]['made'] == s['avg'] and s['moves'][0]['whale'] == '0x1234…7890'


def test_every_coin_can_be_copied_and_a_slow_answer_loses_none():
    was = R.slippage
    def down(coin, usd=300):
        raise OSError
    R.slippage = down
    try:
        for px, szd in ((130., 2), (13., 1), (1.9, 0), (.048, 0), (48_800., 5), (462., 3)):
            r = rider(BTC=px)
            r.szd['BTC'] = szd
            r.follow('0x1', 5e6, {}, T0, T0)
            r.follow('0x1', 5e6, {'BTC': 2e5 / px}, T0 + R.MIN, T0 + R.MIN)
            used = r.b.used('whale', r.px)
            assert 9.99 <= used <= 10 + px * 10 ** -szd, (px, used)
    finally:
        R.slippage = was


def test_a_side_job_that_fails_keeps_the_prices_and_the_buttons():
    r = rider()
    def boom(now):
        raise OSError
    boom.__name__ = 'decide'
    r.decide, r.tell = boom, lambda m: said.append(m)
    said, hl = [], R.hl
    R.hl = lambda body: {c: '101' for c in R.COINS}
    try:
        r.tick(T0)
        assert r.px['BTC'] == 101 and r.live(T0)['money']['bot'] == 100 and 'decide' in r.bad and not said
        r.bad['decide'] = (0, False)
        r.tick(T0 + 3000), r.tick(T0 + 6000)
        assert len(said) == 1
    finally:
        R.hl = hl


def test_the_leaderboard_in_pieces():
    row = lambda i, ever, month=0, value=2e6, vlm=1e6: dict(ethAddress=f'0x{i}', accountValue=str(value), displayName='"ethAddr é' if i == 1 else None, windowPerformances=[
        ['month', dict(pnl=str(month), roi='0', vlm=str(vlm))], ['allTime', dict(pnl=str(ever), roi='0', vlm='1')]])
    text = json.dumps(dict(leaderboardRows=[row(1, 5e6), row(2, 9e6, 8e6), row(3, 7e6, value=5e5), row(4, 7e6, vlm=1e9), row(5, 3e6)]), indent=2).encode()
    for step in (7, 64, 10_000):
        class S(io.BytesIO):
            read = lambda self, n: io.BytesIO.read(self, step)
        assert len(list(R.rows(S(text)))) == 5
    assert R.best(R.rows(io.BytesIO(text)), 2) == {'0x1': 5e6, '0x5': 3e6}


def test_page_and_live_before_and_after():
    r = rider()
    p = r.page()
    assert p['done']['bot'] == dict(n=0, won=0) and p['coins'] == {} and p['checks'] == [] and json.dumps(p)
    decide(r, flat(last=102., first=90.))
    p, l = r.page(), r.live(T0)
    assert len(p['coins']['BTC']['candles']) in (120, 121) and p['coins']['BTC']['high'] == 102.5 and p['open'][0]['coin'] == 'BTC'
    assert list(l['pnl']) == [p['open'][0]['id']] and l['money']['you'] == 100 and l['money']['bot'] < 100


if __name__ == '__main__':
    for name, f in list(globals().items()):
        if name.startswith('test_'):
            f()
            print('ok', name)
