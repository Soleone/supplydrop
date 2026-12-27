"""A field of tangent angles and longitudinal strain along a flexible arm, sampled at 24 fps."""
from math import cos, exp, pi, sin, tau

ANCHORS = ('ground', 'ceiling')
SINGLE = (*ANCHORS, 'tail')


def clips(form):
    moves = dict(Idle=96, Reach=60, Lash=36, Grasp=72, Pulse=48)
    if form in ANCHORS:
        moves.update(Emerge=36, Retract=30, Sweep=54)
    elif form == 'tail':
        moves.update(Wag=30, Sweep=54)
    else:
        moves.update(Swim=48, Recoil=30)
    return moves


def ramp(x):
    x = min(1, max(0, x))
    return x * x * (3 - 2 * x)


def hold(t, start, peak, release, end):
    return ramp((t - start) / (peak - start)) * ramp((end - t) / (end - release))


def body(form, move, t):
    """Offset of the crown along Z and radial squeeze of the mantle or bell."""
    if form in ANCHORS:
        hidden = ramp(1 - t if move == 'Emerge' else t) if move in ('Emerge', 'Retract') else 0
        return (1 if form == 'ceiling' else -1) * 1.08 * hidden, 1
    if form == 'tail':
        return 0, 1
    beat = sin(tau * t)
    if move == 'Swim':
        jet = hold(t, 0, .24, .32, .94)
        return .19 * jet, 1 - .18 * jet
    if move == 'Recoil':
        shock = hold(t, 0, .16, .24, 1)
        return -.13 * shock, 1 + .16 * shock
    return .034 * beat, 1 + .038 * beat


def arm(form, index, count, s, move, t, reach):
    """Yaw, elevation, roll and length ratio. s runs from the socket to the tip."""
    anchor = form in ANCHORS
    phase = index * 2.4
    wave = tau * (t - .84 * s) + phase
    angle = tau * index / count
    curl = ramp((s - .54) / .46)
    if anchor:
        angle = 1.04
        pitch = pi / 2 - .64 * sin(6.6 * s) - 2.6 * curl
    elif form == 'tail':
        # Exit the socket along +Y, then rise and curl back over the tip.
        angle = pi
        pitch = .67 * sin(4.8 * s) + 3.35 * curl
    elif form == 'jellyfish':
        pitch = -1.40 + .29 * cos(s * 8 + phase)
    elif form == 'eldritch':
        pitch = -.58 + .86 * sin(6 * s + phase) * ramp(s * 5) + (3.2 + .8 * sin(phase)) * curl
    else:
        pitch = -.76 + .86 * ramp(s / .44) + (2.3 + 1.4 * sin(phase)) * curl
    yaw = angle + (.17 * sin(wave) + .23 * sin(phase + 5 * s)) * s
    pitch += (.13 + .32 * s) * sin(wave) * ramp(s * 4)
    roll = .55 * sin(wave + .6) * s
    length = 1
    if move == 'Wag':
        yaw += 1.04 * sin(tau * (t - .38 * s)) * ramp(s * 3)
        pitch -= .92 * curl
    elif move == 'Pulse':
        # A short, thick region travels down the arm, followed by a thinner one.
        length += (.26 * exp(-((s - 1.8 * t + .63) / .15) ** 2)
                   - .43 * exp(-((s - 1.8 * t + .4) / .13) ** 2)) * hold(t, 0, .14, .86, 1)
        roll += 2.3 * s * sin(tau * t)
    elif move == 'Swim':
        fold = hold(t - .17 * s, 0, .21, .33, .82)
        pitch += (-1.43 + .25 * sin(wave) - pitch) * fold
        length += .14 * fold
    elif move == 'Recoil':
        flinch = hold(t - .14 * s, 0, .13, .21, .86)
        pitch += flinch * (1.15 * s + 1.7 * curl)
        length -= .24 * flinch
    elif move == 'Sweep':
        swipe = hold(t - .16 * s, .02, .18, .48, .84)
        yaw += ramp(5*s) * swipe * (-2.55 + 3.1 * ramp((t - .21 - .16 * s) / .29))
        level = .34 + (pi/2 - .34) * (1 - s) ** 4 if anchor else .12
        pitch += (level - pitch) * swipe * (1 if anchor else ramp(s * 5))
    elif move in ('Lash', 'Reach', 'Grasp'):
        # The front arm leads. The others brace for impact or close in a staggered ring.
        lag = .11 * (1 - cos(angle)) if not anchor else 0
        u = t - lag * .58
        fast = move == 'Lash'
        bend = hold(u - .16 * s, .01, .18, .18, .32) if fast else 0
        pitch += bend * (.85 + .7 * s) * ramp(s * 4)
        extend = (hold(u - .17 * s, .17, .27, .36, .69) if fast else
                  hold(u - .25 * s, .02, .19, .39, .62))
        if move != 'Grasp' and index != 0:
            pitch += .48 * extend * cos(phase)
            length -= .13 * extend
        else:
            aim = (.14 + (pi/2 - .14) * (1 - s) ** 5 if anchor else
                   -1.32 if form == 'jellyfish' else .12)
            if move == 'Grasp':
                aim += tau * .94 * ramp((s - .37) / .63)
                roll += 1.8 * extend * s
            else:
                # A moving bend unfurls as the reach passes each joint.
                aim += .79 * exp(-((s - (u - .12) * 3.8) / .22) ** 2)
            pitch += (aim - pitch) * extend * ramp(s * 6)
            yaw += ((0 if anchor else angle) - yaw) * extend * ramp(s * 4)
            length += (reach - 1) * extend * ramp(s * 5)
    if form == 'tail':
        # A graft must not change thickness at its seam, even during Pulse.
        length = 1 + (length - 1) * ramp(s * 6)
    if form == 'ceiling':
        pitch, roll = -pitch, -roll
    return yaw, pitch, roll, length
