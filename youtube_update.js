const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { google } = require('googleapis');
const csv = require('csv-parser');

// === Config ===
const SCOPES = ['https://www.googleapis.com/auth/youtube.force-ssl'];
const TOKEN_DIR = path.join(process.env.HOME || process.env.HOMEPATH || process.env.USERPROFILE, '.credentials');
const TOKEN_PATH = path.join(TOKEN_DIR, 'yt-token.json');
const CSV_FILE = path.join(__dirname, 'yt-vids-full.csv');
const DEFAULT_CATEGORY_ID = '22'; // People & Blogs

// === Load client secrets ===
fs.readFile('client_secret.json', (err, content) => {
    if (err) return console.error('Error loading client secret file:', err);
    authorize(JSON.parse(content), updateVideosFromCSV);
});

// === OAuth2 authorization ===
function authorize(credentials, callback) {
    const { client_secret, client_id, redirect_uris } = credentials.installed;
    const oauth2Client = new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);

    fs.readFile(TOKEN_PATH, (err, token) => {
        if (err) return getNewToken(oauth2Client, callback);
        oauth2Client.credentials = JSON.parse(token);
        callback(oauth2Client);
    });
}

function getNewToken(oauth2Client, callback) {
    const authUrl = oauth2Client.generateAuthUrl({ access_type: 'offline', scope: SCOPES });
    console.log('Authorize this app by visiting this url: ', authUrl);

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('Enter the code from that page here: ', (code) => {
        rl.close();
        oauth2Client.getToken(code, (err, token) => {
            if (err) return console.error('Error retrieving access token', err);
            oauth2Client.credentials = token;
            fs.mkdirSync(TOKEN_DIR, { recursive: true });
            fs.writeFileSync(TOKEN_PATH, JSON.stringify(token));
            console.log('Token stored to', TOKEN_PATH);
            callback(oauth2Client);
        });
    });
}

// === Bulk update function ===
async function updateVideosFromCSV(auth) {
    const youtube = google.youtube({ version: 'v3', auth });
    const updates = [];

    fs.createReadStream(CSV_FILE)
        .pipe(csv())
        .on('data', (row) => updates.push(row))
        .on('end', async () => {
            console.log(`Read ${updates.length} rows from CSV.`);

            for (let row of updates) {
                try {
                    // First, get the current video details to merge with updates
                    const currentVideo = await youtube.videos.list({
                        part: 'snippet,status',
                        id: row.videoId
                    });

                    if (!currentVideo.data.items || currentVideo.data.items.length === 0) {
                        console.error(`❌ Video ${row.videoId} not found`);
                        continue;
                    }

                    const existing = currentVideo.data.items[0];

                    const requestBody = {
                        id: row.videoId,
                        snippet: {
                            ...existing.snippet,
                            title: row.title,
                            description: row.description,
                            tags: row.tags ? row.tags.split('|').filter(t => t.trim()) : [],
                            categoryId: row.categoryId && row.categoryId.trim() !== '' 
                                ? row.categoryId 
                                : existing.snippet.categoryId || DEFAULT_CATEGORY_ID
                        },
                        status: {
                            ...existing.status,
                            privacyStatus: row.privacyStatus || existing.status.privacyStatus || 'private'
                        }
                    };

                    await youtube.videos.update({
                        part: 'snippet,status',
                        requestBody
                    });

                    console.log(`✅ Updated video ${row.videoId}: ${row.title}`);
                    await new Promise(res => setTimeout(res, 1000)); // Delay 1s between requests

                } catch (err) {
                    console.error(`❌ Failed to update ${row.videoId}:`, err.message || err);
                    if (err.errors) {
                        err.errors.forEach(e => console.error(`   - ${e.message}`));
                    }
                }
            }

            console.log('✅ All videos processed.');
        });
}