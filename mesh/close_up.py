"""Shows a painter only the part of a picture that has to change. Shown the whole picture with the part tinted or as a mask,
the local painters draw the tint and the mask into it. Up close they can't miss the part, and everything else stays as it was."""
from PIL import Image, ImageChops, ImageDraw, ImageFilter

# How far the close-up goes past the marked part, which is about as big as what is new.
AROUND = 1.5


def close_up(picture, marked):
    """The square around what is tinted in marked, and where in the picture it is."""
    left, top, right, bottom = ImageChops.difference(picture, marked).getbbox()
    size = min(round(max(right - left, bottom - top) * AROUND), *picture.size)
    left, top = (min(max(round((low + high - size) / 2), 0), whole - size) for low, high, whole in
                 ((left, right, picture.width), (top, bottom, picture.height)))
    box = left, top, left + size, top + size
    return picture.crop(box).resize((1024, 1024), Image.LANCZOS), box


def put_back(picture, drawn, box):
    """The picture with the close-up in it again, with soft edges, except where the picture ends too."""
    size = box[2] - box[0]
    edge = round(size * .06)
    inner = [low + (edge if low > 0 else -edge) for low in box[:2]]
    outer = [high + (-edge if high < whole else edge) for high, whole in zip(box[2:], picture.size)]
    # Drawn with room around it: past the picture's own edges there is nothing to fade to.
    soft = Image.new("L", (picture.width + 4 * edge, picture.height + 4 * edge))
    ImageDraw.Draw(soft).rectangle([at + 2 * edge for at in (*inner, *outer)], fill=255)
    soft = soft.filter(ImageFilter.GaussianBlur(edge / 3)).crop([at + 2 * edge for at in box])
    whole = picture.copy()
    whole.paste(drawn.resize((size, size), Image.LANCZOS), box[:2], soft)
    return whole
