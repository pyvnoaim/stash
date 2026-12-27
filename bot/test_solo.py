"""Solo's rules and its money. Run: python3 bot/test_solo.py"""
import sqlite3
import solo as S

B, T0 = S.BAR, 1_000 * S.BAR


def flat(n=130, px=100., last=None):
    c = [[T0 + i * B, px, px + 1, px - 1, px] for i in range(n)]
    if last:
        c[-1] = [c[-1][0], px, max(px, last) + .5, min(px, last) - .5, last]
    return c


def bot():
    return S.Solo(sqlite3.connect(':memory:'))


def held(side=1, sz=1., stop=97.):
    b = bot()
    b.enter('BTC', side, T0, T0, 100., stop, sz)
    return b, b.open()[0]


def test_signal_needs_a_close_outside():
    assert S.signal(S.levels(flat())) == 0
    assert S.signal(S.levels(flat(last=101.))) == 0  # at the high is not above it
    assert S.signal(S.levels(flat(last=101.1))) == 1 and S.signal(S.levels(flat(last=98.9))) == -1


def test_missing_or_late_candles_are_refused():
    c = flat()
    end = c[-1][0] + B
    assert S.whole(c, end) and not S.whole(c, end + B) and not S.whole(c[:50] + c[51:], end) and not S.whole(c[-100:], end)


def test_a_stop_out_loses_one_percent_with_costs():
    b, v = bot(), S.levels(flat(last=102.))
    for side in (1, -1):
        entry, stop, sz = b.size(v, side, 102., .0005, 5, 100., 0.)
        b.db.execute('DELETE FROM trades')
        b.enter('BTC', side, T0, T0, entry, stop, sz)
        loss = b.close(b.open()[0], stop * (1 - side * .0005), T0 + B, 'stop')
        assert -1.001 <= loss <= -.97, loss


def test_all_positions_stay_under_three_times_the_money():
    v = dict(S.levels(flat(last=102.)), atr=.05)  # a tiny stop wants a huge position
    b = bot()
    entry, _, sz = b.size(v, 1, 102., 0., 5, 100., 0.)
    assert entry * sz <= 300.001
    entry, _, sz = b.size(v, 1, 102., 0., 5, 100., 250.)
    assert entry * sz <= 50.001
    assert b.size(v, 1, 102., 0., 5, 100., 300.)[2] == 0 and b.size(v, 1, 102., 0., 5, -5., 0.)[2] == 0


def test_a_trade_too_small_or_rounded_up_is_none():
    b, v = bot(), S.levels(flat(last=102.))
    assert b.size(v, 1, 102., 0., 5, 9., 0.)[2] == 0  # under $10
    entry, stop, sz = b.size(v, 1, 102., 0., 1, 1000., 0.)
    assert sz == round(sz, 1) and sz * (entry - stop) <= 10


def test_stop_touch_gap_and_restart():
    b, p = held()
    m = lambda i, o, h, l: [p['seen'] + i * S.MIN, o, h, l, o]
    assert b.stopped(p, [m(0, 100, 101, 97.1)], 0) is None
    assert b.stopped(p, [m(0, 100, 101, 98), m(1, 98, 99, 96), m(2, 99, 105, 99)], 0)[1] == 97  # came back since, still a stop
    assert b.stopped(p, [m(0, 95, 96, 94)], 0)[1] == 95  # opened beyond it: the worse price
    assert b.stopped(p, [m(-1, 90, 91, 89)], 0) is None  # before the entry
    _, s = held(side=-1, stop=103.)
    assert b.stopped(s, [m(0, 100, 103, 99)], .001)[1] > 103


def test_one_trade_per_coin_and_candle():
    b, p = held()
    b.enter('BTC', -1, T0 + B, T0 + B, 100., 103., 1.)
    assert len(b.open()) == 1 and b.open()[0]['side'] == 1
    b.close(p, 101., T0 + B, 'turned')
    b.close(p, 200., T0 + B, 'turned')  # a second close changes nothing
    assert abs(b.cash() - (101 - .045 - .04545)) < 1e-6, b.cash()
    b.enter('BTC', 1, T0, T0 + B, 100., 97., 1.)  # the same candle again after a restart
    assert not b.open()


def test_the_last_hour_is_paid_after_the_close():
    b, p = held()  # opened on the hour
    assert not b.unpaid(T0 + S.H + S.MIN) and len(b.unpaid(T0 + S.H + 3 * S.MIN)) == 1  # not before it is listed
    shut = T0 + S.H + 25_000
    before = b.close(p, 100., shut, 'turned')
    assert not b.unpaid(shut)
    (q, until), = b.unpaid(T0 + S.H + 3 * S.MIN)
    assert until == shut
    b.paid(q, [(T0 + S.H, .001)], q['exit'])
    assert abs(b.cash() - 100 - (before - .1)) < 1e-9 and not b.unpaid(T0 + S.H + 3 * S.MIN)
    b, p = held(side=-1, stop=103.)
    b.paid(p, [(T0 + S.H, .001)], 100.)
    p = b.open()[0]
    assert p['pnl'] is None and abs(p['funding'] - .1) < 1e-9  # a short gets it, an open one stays open


def test_reasons_against_an_entry():
    b, v = bot(), S.levels(flat(last=102.))
    no = lambda **k: b.why_not(**{**dict(v=v, side=1, funding8h=0., btc_hour=0., eq=100., day_eq=100., late=0), **k})
    assert no() is None and no(funding8h=.0006) and no(btc_hour=-.04) and no(eq=96.9) and no(late=S.LATE + 1) and no(v=dict(v, atr=5.))
    assert no(side=-1, funding8h=.0006) is None and no(side=-1, funding8h=-.0006)


def test_leaves_on_the_other_side_or_after_30_days():
    b, p = held()
    assert b.leave(p, S.levels(flat()), T0 + B) is None
    assert b.leave(p, S.levels(flat(last=98.)), T0 + B) == 'turned'
    assert b.leave(p, S.levels(flat()), T0 + S.MAX_HOLD) == 'time'


def test_page_before_and_after_the_first_look():
    b = bot()
    assert S.page(b)['money'] == 100
    b, p = held()
    b.put('mids', {'BTC': 110.}), b.put('candles', {'BTC': flat()}), b.put('beat', T0)
    s = S.page(b)
    assert abs(s['money'] - 109.91) < .01 and s['open'][0]['pnl'] == 9.91 and s['next'] > T0
    b.put('candles', {'BTC': flat(last=105.)})  # its last candle counts for the next breakout
    assert S.page(b)['coins']['BTC']['high'] == 105.5


if __name__ == '__main__':
    for name, f in list(globals().items()):
        if name.startswith('test_'):
            f()
            print('ok', name)
