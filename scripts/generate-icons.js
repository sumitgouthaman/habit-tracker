import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SOURCE_ICON = path.join(__dirname, '../public/icon.svg');
const PUBLIC_DIR = path.join(__dirname, '../public');

async function generateIcons() {
    console.log('Generating icons from public/icon.svg...');

    if (!fs.existsSync(SOURCE_ICON)) {
        console.error('Error: public/icon.svg not found!');
        process.exit(1);
    }

    try {
        const standardIcons = [
            { name: 'pwa-192x192.png', size: 192 },
            { name: 'pwa-512x512.png', size: 512 },
            { name: 'apple-touch-icon.png', size: 180 },
            { name: 'favicon-32x32.png', size: 32 },
            { name: 'favicon.ico', size: 64 }
        ];

        for (const { name, size } of standardIcons) {
            await sharp(SOURCE_ICON)
                .resize(size, size)
                .png()
                .toFile(path.join(PUBLIC_DIR, name));
            console.log(`Generated ${name}`);
        }

        const MASKABLE_SIZE = 512;
        const ICON_SIZE = Math.floor(MASKABLE_SIZE * 0.65);

        const background = await sharp({
            create: {
                width: MASKABLE_SIZE,
                height: MASKABLE_SIZE,
                channels: 4,
                background: '#1e293b'
            }
        }).png().toBuffer();

        const iconBuffer = await sharp(SOURCE_ICON)
            .resize(ICON_SIZE, ICON_SIZE)
            .png()
            .toBuffer();

        await sharp(background)
            .composite([{ input: iconBuffer, gravity: 'center' }])
            .toFile(path.join(PUBLIC_DIR, 'maskable-icon-512x512.png'));

        console.log('Generated maskable-icon-512x512.png');
    } catch (error) {
        console.error('Error generating icons:', error);
        process.exit(1);
    }
}

generateIcons();
