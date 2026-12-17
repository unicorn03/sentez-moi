import { app } from './app';
import { env } from './config/env';
import { prisma } from './config/prisma';

const server = app.listen(env.PORT, () => {
    console.log(`Server Sentez-moi berjalan di http://localhost:${env.PORT}`);
});

async function shutdown() {
    console.log('Menutup server dan koneksi database...');
    server.close(async () => {
        await prisma.$disconnect();
        process.exit(0);
    });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
