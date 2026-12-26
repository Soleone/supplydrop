"""Makes a generated take ready for a game."""
import numpy as np

QUIET = 10 ** (-50 / 20)  # against the peak
LOUDNESS, CEILING = 10 ** (-20 / 20), 10 ** (-1 / 20)


def finish(audio, rate, mono):
    """Cuts the silence around a sound, so it plays when it is triggered, and makes its loudest moment as loud as that
    of every other sound. audio is samples by channels."""
    if audio.size == 0:
        raise RuntimeError("The model returned empty or invalid audio.")
    if mono:
        audio = audio.mean(1, keepdims=True)
    peak = np.abs(audio).max()
    if not 0 < peak < np.inf:
        raise RuntimeError("The model returned empty or invalid audio.")
    loud = np.flatnonzero(np.abs(audio).max(1) > peak * QUIET)
    if loud.size == 0:
        raise RuntimeError("The model returned empty or invalid audio.")
    before, after = int(.005 * rate), int(.05 * rate)
    start, end = max(loud[0] - before, 0), min(loud[-1] + after, len(audio))
    faded = audio[start:end].copy()
    # Cuts in the middle of a sound would click.
    for cut, samples in ((start > 0, before), (end < len(audio), after)):
        samples = min(samples, len(faded))
        if cut:
            faded[:samples] *= np.linspace(0, 1, samples)[:, None]
        faded = faded[::-1]
    window = min(int(.4 * rate), len(faded))
    power = np.concatenate([[0], np.cumsum((faded ** 2).mean(1), dtype=np.float64)])
    loudest = np.sqrt(np.maximum(power[window:] - power[:-window], 0.0).max() / window)
    faded_peak = np.abs(faded).max()
    if not (loudest > 0 and faded_peak > 0):
        raise RuntimeError("The model returned empty or invalid audio.")
    return faded * min(LOUDNESS / loudest, CEILING / faded_peak)
