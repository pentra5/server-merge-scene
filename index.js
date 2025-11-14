const express = require('express');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const cors = require('cors');

ffmpeg.setFfmpegPath(ffmpegPath);

const app = express();
const PORT = 3000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Health check
app.get('/', (req, res) => {
  res.json({ 
    status: 'healthy', 
    message: 'FFmpeg Video Merger API',
    endpoints: {
      mergeVideos: 'POST /merge-videos - Merge 2 videos (scene1 + scene2)',
      mergeVideoAudio: 'POST /merge - Merge video + audio'
    }
  });
});

// ============================================
// ENDPOINT 1: MERGE 2 VIDEOS (SCENE 1 + SCENE 2)
// ============================================
app.post('/merge-videos', async (req, res) => {
  const { video1Url, video2Url } = req.body;
  
  console.log('=== Merge Videos Request ===');
  console.log('Scene 1 URL:', video1Url);
  console.log('Scene 2 URL:', video2Url);
  
  // Validation
  if (!video1Url || !video2Url) {
    return res.status(400).json({ 
      error: 'Missing required fields',
      required: ['video1Url', 'video2Url'],
      received: { video1Url: !!video1Url, video2Url: !!video2Url }
    });
  }
  
  const startTime = Date.now();
  let video1Path, video2Path, listPath, outputPath;
  
  try {
    const tempDir = '/tmp';
    const timestamp = Date.now();
    const randomId = Math.random().toString(36).substring(7);
    
    // Define temp file paths
    video1Path = path.join(tempDir, `scene1_${timestamp}_${randomId}.mp4`);
    video2Path = path.join(tempDir, `scene2_${timestamp}_${randomId}.mp4`);
    listPath = path.join(tempDir, `concat_${timestamp}_${randomId}.txt`);
    outputPath = path.join(tempDir, `merged_${timestamp}_${randomId}.mp4`);
    
    console.log('Temp files created:', { 
      video1Path, 
      video2Path, 
      listPath, 
      outputPath 
    });
    
    // ===================================
    // STEP 1: Download Scene 1 (Video 1)
    // ===================================
    console.log('Downloading Scene 1...');
    const video1Response = await axios.get(video1Url, { 
      responseType: 'stream',
      timeout: 90000, // 90 detik timeout
      maxContentLength: 100 * 1024 * 1024, // Max 100MB
      headers: {
        'User-Agent': 'Mozilla/5.0'
      }
    });
    
    const video1Writer = fs.createWriteStream(video1Path);
    video1Response.data.pipe(video1Writer);
    
    await new Promise((resolve, reject) => {
      video1Writer.on('finish', resolve);
      video1Writer.on('error', reject);
    });
    
    const video1Size = fs.statSync(video1Path).size;
    console.log(`✅ Scene 1 downloaded: ${(video1Size / 1024 / 1024).toFixed(2)} MB`);
    
    // ===================================
    // STEP 2: Download Scene 2 (Video 2)
    // ===================================
    console.log('Downloading Scene 2...');
    const video2Response = await axios.get(video2Url, { 
      responseType: 'stream',
      timeout: 90000,
      maxContentLength: 100 * 1024 * 1024,
      headers: {
        'User-Agent': 'Mozilla/5.0'
      }
    });
    
    const video2Writer = fs.createWriteStream(video2Path);
    video2Response.data.pipe(video2Writer);
    
    await new Promise((resolve, reject) => {
      video2Writer.on('finish', resolve);
      video2Writer.on('error', reject);
    });
    
    const video2Size = fs.statSync(video2Path).size;
    console.log(`✅ Scene 2 downloaded: ${(video2Size / 1024 / 1024).toFixed(2)} MB`);
    
    // ===================================
    // STEP 3: Create Concat List File
    // ===================================
    // PENTING: Urutan di sini menentukan urutan video final!
    // Scene 1 HARUS di atas Scene 2
    const listContent = `file '${video1Path}'\nfile '${video2Path}'`;
    fs.writeFileSync(listPath, listContent);
    console.log('✅ Concat list created:');
    console.log(listContent);
    
    // ===================================
    // STEP 4: Merge Videos dengan FFmpeg
    // ===================================
    console.log('Merging videos with FFmpeg (Scene 1 → Scene 2)...');
    
    await new Promise((resolve, reject) => {
      ffmpeg()
        .input(listPath)
        .inputOptions([
          '-f', 'concat',    // Use concat demuxer
          '-safe', '0'        // Allow absolute paths
        ])
        .outputOptions([
          '-c', 'copy',           // Copy codec (no re-encoding, faster!)
          '-movflags', '+faststart', // Optimize for streaming
          '-y'                    // Overwrite output file
        ])
        .output(outputPath)
        .on('start', (cmd) => {
          console.log('FFmpeg command:', cmd);
        })
        .on('progress', (progress) => {
          if (progress.percent) {
            console.log(`Merging progress: ${progress.percent.toFixed(1)}%`);
          }
        })
        .on('end', () => {
          console.log('✅ Videos merged successfully!');
          resolve();
        })
        .on('error', (err, stdout, stderr) => {
          console.error('❌ FFmpeg error:', err.message);
          console.error('FFmpeg stderr:', stderr);
          reject(new Error(`FFmpeg merge failed: ${err.message}`));
        })
        .run();
    });
    
    // ===================================
    // STEP 5: Verify Output File
    // ===================================
    if (!fs.existsSync(outputPath)) {
      throw new Error('Output file was not created by FFmpeg');
    }
    
    const outputSize = fs.statSync(outputPath).size;
    console.log(`✅ Merged video created: ${(outputSize / 1024 / 1024).toFixed(2)} MB`);
    
    // ===================================
    // STEP 6: Convert to Base64
    // ===================================
    console.log('Converting merged video to base64...');
    const mergedVideoBuffer = fs.readFileSync(outputPath);
    const base64Video = mergedVideoBuffer.toString('base64');
    
    const processingTime = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ Processing completed in ${processingTime}s`);
    
    // ===================================
    // STEP 7: Cleanup Temp Files
    // ===================================
    console.log('Cleaning up temp files...');
    try {
      [video1Path, video2Path, listPath, outputPath].forEach(file => {
        if (fs.existsSync(file)) {
          fs.unlinkSync(file);
          console.log(`Deleted: ${path.basename(file)}`);
        }
      });
    } catch (cleanupError) {
      console.error('⚠️ Cleanup warning:', cleanupError.message);
    }
    
    console.log('=== Merge Videos Success ===');
    
    // Return response
    res.json({ 
      success: true,
      base64: base64Video,
      stats: {
        scene1Size: video1Size,
        scene2Size: video2Size,
        mergedSize: outputSize,
        scene1SizeMB: (video1Size / 1024 / 1024).toFixed(2),
        scene2SizeMB: (video2Size / 1024 / 1024).toFixed(2),
        mergedSizeMB: (outputSize / 1024 / 1024).toFixed(2),
        processingTime: parseFloat(processingTime)
      },
      message: 'Scene 1 and Scene 2 merged successfully'
    });
    
  } catch (error) {
    console.error('=== Merge Videos Error ===');
    console.error('Error:', error.message);
    console.error('Stack:', error.stack);
    
    // Cleanup on error
    try {
      [video1Path, video2Path, listPath, outputPath].forEach(file => {
        if (file && fs.existsSync(file)) {
          fs.unlinkSync(file);
        }
      });
    } catch (cleanupError) {
      console.error('Cleanup error:', cleanupError.message);
    }
    
    res.status(500).json({ 
      success: false,
      error: error.message,
      details: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

// ============================================
// ENDPOINT 2: MERGE VIDEO + AUDIO
// ============================================
app.post('/merge', async (req, res) => {
  const { videoUrl, audioUrl } = req.body;
  
  console.log('=== Merge Video + Audio Request ===');
  console.log('Video URL:', videoUrl);
  console.log('Audio URL:', audioUrl);
  
  if (!videoUrl || !audioUrl) {
    return res.status(400).json({ 
      error: 'Missing required fields',
      required: ['videoUrl', 'audioUrl']
    });
  }
  
  const startTime = Date.now();
  let videoPath, audioPath, outputPath;
  
  try {
    const tempDir = '/tmp';
    const timestamp = Date.now();
    const randomId = Math.random().toString(36).substring(7);
    
    videoPath = path.join(tempDir, `video_${timestamp}_${randomId}.mp4`);
    audioPath = path.join(tempDir, `audio_${timestamp}_${randomId}.mp3`);
    outputPath = path.join(tempDir, `final_${timestamp}_${randomId}.mp4`);
    
    // Download video
    console.log('Downloading video...');
    const videoResponse = await axios.get(videoUrl, { 
      responseType: 'stream',
      timeout: 90000,
      maxContentLength: 100 * 1024 * 1024
    });
    
    const videoWriter = fs.createWriteStream(videoPath);
    videoResponse.data.pipe(videoWriter);
    await new Promise((resolve, reject) => {
      videoWriter.on('finish', resolve);
      videoWriter.on('error', reject);
    });
    
    const videoSize = fs.statSync(videoPath).size;
    console.log(`✅ Video downloaded: ${(videoSize / 1024 / 1024).toFixed(2)} MB`);
    
    // Download audio
    console.log('Downloading audio...');
    const audioResponse = await axios.get(audioUrl, { 
      responseType: 'stream',
      timeout: 90000,
      maxContentLength: 50 * 1024 * 1024
    });
    
    const audioWriter = fs.createWriteStream(audioPath);
    audioResponse.data.pipe(audioWriter);
    await new Promise((resolve, reject) => {
      audioWriter.on('finish', resolve);
      audioWriter.on('error', reject);
    });
    
    const audioSize = fs.statSync(audioPath).size;
    console.log(`✅ Audio downloaded: ${(audioSize / 1024 / 1024).toFixed(2)} MB`);
    
    // Merge video + audio
    console.log('Merging video + audio...');
    await new Promise((resolve, reject) => {
      ffmpeg()
        .input(videoPath)
        .input(audioPath)
        .outputOptions([
          '-c:v', 'copy',        // Copy video codec
          '-c:a', 'aac',         // Encode audio to AAC
          '-b:a', '192k',        // Audio bitrate
          '-shortest',           // Stop at shortest input
          '-movflags', '+faststart',
          '-y'
        ])
        .output(outputPath)
        .on('start', (cmd) => {
          console.log('FFmpeg command:', cmd);
        })
        .on('progress', (progress) => {
          if (progress.percent) {
            console.log(`Progress: ${progress.percent.toFixed(1)}%`);
          }
        })
        .on('end', () => {
          console.log('✅ Video + audio merged!');
          resolve();
        })
        .on('error', (err, stdout, stderr) => {
          console.error('❌ FFmpeg error:', err.message);
          console.error('FFmpeg stderr:', stderr);
          reject(new Error(`FFmpeg failed: ${err.message}`));
        })
        .run();
    });
    
    const outputSize = fs.statSync(outputPath).size;
    console.log(`✅ Final video: ${(outputSize / 1024 / 1024).toFixed(2)} MB`);
    
    // Convert to base64
    const finalVideo = fs.readFileSync(outputPath);
    const base64Video = finalVideo.toString('base64');
    
    const processingTime = ((Date.now() - startTime) / 1000).toFixed(2);
    
    // Cleanup
    [videoPath, audioPath, outputPath].forEach(file => {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    });
    
    console.log('=== Merge Video + Audio Success ===');
    
    res.json({ 
      success: true,
      base64: base64Video,
      stats: {
        outputSizeMB: (outputSize / 1024 / 1024).toFixed(2),
        processingTime: parseFloat(processingTime)
      }
    });
    
  } catch (error) {
    console.error('=== Merge Video + Audio Error ===');
    console.error('Error:', error.message);
    
    // Cleanup on error
    try {
      [videoPath, audioPath, outputPath].forEach(file => {
        if (file && fs.existsSync(file)) fs.unlinkSync(file);
      });
    } catch (cleanupError) {
      console.error('Cleanup error:', cleanupError.message);
    }
    
    res.status(500).json({ 
      success: false,
      error: error.message
    });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 FFmpeg Merger API running on port ${PORT}`);
  console.log(`📍 Endpoints:`);
  console.log(`   POST /merge-videos - Merge 2 videos`);
  console.log(`   POST /merge - Merge video + audio`);
});