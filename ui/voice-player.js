let playing;

export function stopVoiceAudio(audio) {
    if (playing === audio) playing = undefined;
    audio.pause();
}

export async function playVoiceAudio(audio) {
    if (playing && playing !== audio) stopVoiceAudio(playing);
    playing = audio;
    try {
        await audio.play();
    } catch (error) {
        if (playing === audio) playing = undefined;
        throw error;
    }
}

export function formatAudioDuration(duration) {
    if (!Number.isFinite(duration) || duration < 0) return '–:––';
    const seconds = Math.floor(duration);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
