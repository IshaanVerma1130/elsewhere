import os
import sys
from PIL import Image, ImageDraw, ImageFilter

# python3 scripts/export-app-icons.py <master-1024.png>
MASTER_PATH = sys.argv[1]
PROJECT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC_ICONS_DIR = os.path.join(PROJECT_DIR, 'public/icons')
PAPER_COLOR = (244, 241, 234, 255) # #f4f1ea

def export_icons():
    master = Image.open(MASTER_PATH).convert('RGBA')
    width, height = master.size # 1024, 1024

    # 1. Standard Squircle Mask for transparent corners
    mask = Image.new('L', (width, height), 0)
    draw = ImageDraw.Draw(mask)
    # Radius ~225 gives standard app icon squircle curve at 1024
    draw.rounded_rectangle([0, 0, width, height], radius=224, fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(radius=1.5))

    master_transparent = master.copy()
    master_transparent.putalpha(mask)

    # 2. Export public/icons/icon-512.png
    icon_512 = master_transparent.resize((512, 512), Image.Resampling.LANCZOS)
    icon_512.save(os.path.join(PUBLIC_ICONS_DIR, 'icon-512.png'), 'PNG', optimize=True)
    print('✓ Exported public/icons/icon-512.png')

    # 3. Export public/icons/icon-192.png
    icon_192 = master_transparent.resize((192, 192), Image.Resampling.LANCZOS)
    icon_192.save(os.path.join(PUBLIC_ICONS_DIR, 'icon-192.png'), 'PNG', optimize=True)
    print('✓ Exported public/icons/icon-192.png')

    # 4. Export app/apple-icon.png (180x180)
    # Apple touch icons must be fully opaque (no transparency)
    apple_canvas = Image.new('RGBA', (180, 180), PAPER_COLOR)
    scaled_master = master.resize((180, 180), Image.Resampling.LANCZOS)
    apple_canvas.paste(scaled_master, (0, 0))
    apple_canvas.save(os.path.join(PROJECT_DIR, 'app/apple-icon.png'), 'PNG', optimize=True)
    print('✓ Exported app/apple-icon.png')

    # 5. Export public/icons/icon-maskable-512.png (512x512)
    # Must be fully opaque with ~20% safe zone padding (scale to ~78%)
    maskable_canvas = Image.new('RGBA', (512, 512), PAPER_COLOR)
    scaled_dim = int(512 * 0.80) # 409px
    offset = (512 - scaled_dim) // 2
    scaled_emblem = master_transparent.resize((scaled_dim, scaled_dim), Image.Resampling.LANCZOS)
    maskable_canvas.paste(scaled_emblem, (offset, offset), scaled_emblem)
    maskable_canvas.save(os.path.join(PUBLIC_ICONS_DIR, 'icon-maskable-512.png'), 'PNG', optimize=True)
    print('✓ Exported public/icons/icon-maskable-512.png')

if __name__ == '__main__':
    export_icons()
