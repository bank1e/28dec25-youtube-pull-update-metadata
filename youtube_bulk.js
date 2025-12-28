const fs = require('fs');
const readline = require('readline');
const { google } = require('googleapis');
const path = require('path');
const csvWriter = require('csv-write-stream'); // npm install csv-write-stream

// === Config ===
const SCOPES = ['https://www.googleapis.com/auth/youtube.readonly'];
const TOKEN_DIR = path.join(process.env.HOME || process.env.HOMEPATH || process.env.USERPROFILE, '.credentials');
const TOKEN_PATH = path.join(TOKEN_DIR, 'yt-token.json');
const OUTPUT_CSV = path.join(__dirname, 'yt-vids-full.csv');

// === Load client secrets ===
fs.readFile('client_secret.json', (err, content) => {
    if (err) {
        console.error('Error loading client secret file: ' + err);
        return;
    }
    authorize(JSON.parse(content), listAllVideos);
});

// === OAuth2 authorization ===
function authorize(credentials, callback) {
    const { client_secret, client_id, redirect_uris } = credentials.installed;
    const oauth2Client = new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);

    fs.readFile(TOKEN_PATH, (err, token) => {
        if (err) {
            getNewToken(oauth2Client, callback);
        } else {
            oauth2Client.credentials = JSON.parse(token);
            callback(oauth2Client);
        }
    });
}

function getNewToken(oauth2Client, callback) {
    const authUrl = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        scope: SCOPES
    });
    console.log('Authorize this app by visiting this url: ', authUrl);

    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });

    rl.question('Enter the code from that page here: ', (code) => {
        rl.close();
        oauth2Client.getToken(code, (err, token) => {
            if (err) {
                console.error('Error retrieving access token', err);
                return;
            }
            oauth2Client.credentials = token;
            storeToken(token);
            callback(oauth2Client);
        });
    });
}

function storeToken(token) {
    try {
        fs.mkdirSync(TOKEN_DIR, { recursive: true });
    } catch (err) {
        if (err.code !== 'EEXIST') throw err;
    }
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(token));
    console.log('Token stored to ' + TOKEN_PATH);
}

// === Main function to pull all videos and write CSV ===
async function listAllVideos(auth) {
    const youtube = google.youtube({ version: 'v3', auth });

    // Step 1: Get uploads playlist ID
    const channelRes = await youtube.channels.list({
        part: 'contentDetails',
        mine: true
    });

    const uploadsPlaylistId = channelRes.data.items[0].contentDetails.relatedPlaylists.uploads;
    console.log('Uploads playlist ID:', uploadsPlaylistId);

    // Step 2: Retrieve all videos in playlist (pagination)
    let videoIds = [];
    let nextPageToken = null;

    do {
        const playlistRes = await youtube.playlistItems.list({
            part: 'snippet',
            playlistId: uploadsPlaylistId,
            maxResults: 50,
            pageToken: nextPageToken
        });

        playlistRes.data.items.forEach(item => {
            videoIds.push(item.snippet.resourceId.videoId);
        });

        nextPageToken = playlistRes.data.nextPageToken;
    } while (nextPageToken);

    console.log(`Total videos retrieved: ${videoIds.length}`);

    // Step 3: Retrieve full metadata for each video (batch in chunks of 50)
    let allVideos = [];

    for (let i = 0; i < videoIds.length; i += 50) {
        const batchIds = videoIds.slice(i, i + 50).join(',');

        const videoRes = await youtube.videos.list({
            part: 'snippet,status,recordingDetails',
            id: batchIds
        });

        videoRes.data.items.forEach(item => {
            allVideos.push({
                videoId: item.id,
                title: item.snippet.title,
                description: item.snippet.description,
                tags: item.snippet.tags ? item.snippet.tags.join('|') : '',
                privacyStatus: item.status.privacyStatus,
                recordingDate: item.recordingDetails ? item.recordingDetails.recordingDate || '' : '',
                defaultAudioLanguage: item.snippet.defaultAudioLanguage || '',
                defaultLanguage: item.snippet.defaultLanguage || ''
            });
        });
    }

    // Step 4: Write to CSV
    const writer = csvWriter({ headers: ['videoId','title','description','tags','privacyStatus','recordingDate','defaultAudioLanguage','defaultLanguage'] });
    writer.pipe(fs.createWriteStream(OUTPUT_CSV));
    allVideos.forEach(v => writer.write(v));
    writer.end();

    console.log('CSV generated at:', OUTPUT_CSV);
}