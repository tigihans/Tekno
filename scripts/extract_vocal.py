#!/usr/bin/env python3
"""Local AI vocal stem separator using UVR-MDX-NET ONNX (numpy + onnxruntime only)."""
import argparse
import os
import sys
import wave

import numpy as np


N_FFT = 6144
HOP = 1024
COMPENSATE = 1.035


def read_wav_stereo_float(path):
    with wave.open(path, 'rb') as w:
        sr = w.getframerate()
        nch = w.getnchannels()
        sw = w.getsampwidth()
        frames = w.readframes(w.getnframes())
    if sw != 2:
        raise ValueError(f'Expected 16-bit PCM WAV, got {sw * 8}-bit')
    raw = np.frombuffer(frames, dtype='<i2').astype(np.float32) / 32768.0
    if nch == 1:
        audio = np.stack([raw, raw], axis=0)
    else:
        reshaped = raw.reshape(-1, nch).T
        audio = reshaped[:2] if nch >= 2 else np.vstack([reshaped[0], reshaped[0]])
    return audio, sr


def write_wav_float(path, audio, sr):
    # audio shape: (ch, samples) or (samples,)
    if audio.ndim == 1:
        audio = audio[None, :]
    nch = audio.shape[0]
    clipped = np.clip(audio, -1.0, 1.0)
    pcm = np.round(clipped * 32767.0).astype('<i2')
    interleaved = pcm.T.reshape(-1)
    with wave.open(path, 'wb') as w:
        w.setnchannels(nch)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(interleaved.tobytes())


def make_window(n_fft=N_FFT):
    return np.hanning(n_fft + 1)[:-1].astype(np.float32)


def stft_1d(x, n_fft=N_FFT, hop=HOP, window=None):
    if window is None:
        window = make_window(n_fft)
    pad = n_fft // 2
    x_pad = np.pad(x, (pad, pad), mode='reflect')
    n_frames = 1 + (len(x_pad) - n_fft) // hop
    # Strided view over frames without copying the full padded buffer twice
    shape = (n_frames, n_fft)
    strides = (x_pad.strides[0] * hop, x_pad.strides[0])
    frames = np.lib.stride_tricks.as_strided(x_pad, shape=shape, strides=strides)
    windowed = frames * window[None, :]
    spec = np.fft.rfft(windowed, n=n_fft, axis=-1).T  # (n_fft//2 + 1, n_frames)
    return spec.astype(np.complex64)


def istft_1d(spec, length, n_fft=N_FFT, hop=HOP, window=None):
    if window is None:
        window = make_window(n_fft)
    n_frames = spec.shape[1]
    pad = n_fft // 2
    out_len = (n_frames - 1) * hop + n_fft
    frames = np.fft.irfft(spec.T, n=n_fft, axis=-1).astype(np.float32) * window[None, :]
    out = np.zeros(out_len, dtype=np.float32)
    win_sq = np.zeros(out_len, dtype=np.float32)
    w2 = window * window
    for i in range(n_frames):
        s = i * hop
        out[s:s + n_fft] += frames[i]
        win_sq[s:s + n_fft] += w2
    mask = win_sq > 1e-8
    out[mask] /= win_sq[mask]
    return out[pad:pad + length]


def trim_and_normalize(audio, sr, thr_ratio=0.02, pre_s=0.05, tail_s=0.15, target_db=-1.0):
    if audio.shape[1] == 0:
        return audio
    env = np.max(np.abs(audio), axis=0)
    peak = float(np.max(env))
    if peak < 1e-6:
        return audio
    thr = peak * thr_ratio
    hits = np.flatnonzero(env >= thr)
    if hits.size > 0:
        s_idx = max(0, int(hits[0] - pre_s * sr))
        e_idx = min(audio.shape[1], int(hits[-1] + tail_s * sr))
        if e_idx > s_idx:
            audio = audio[:, s_idx:e_idx].copy()
    # Anti-click fades
    fi = min(int(0.005 * sr), audio.shape[1])
    if fi > 1:
        audio[:, :fi] *= np.linspace(0.0, 1.0, fi, dtype=np.float32)[None, :]
    fo = min(int(0.015 * sr), audio.shape[1])
    if fo > 1:
        audio[:, -fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)[None, :]
    # Peak normalize
    peak2 = float(np.max(np.abs(audio)))
    target = 10.0 ** (target_db / 20.0)
    if peak2 > 1e-6:
        audio = audio * (target / peak2)
    return audio


def load_mdx_session(model_path):
    import onnxruntime as ort

    sess = ort.InferenceSession(model_path, providers=['CPUExecutionProvider'])
    inp = sess.get_inputs()[0]
    shape = inp.shape
    dim_f = int(shape[2]) if isinstance(shape[2], int) else 3072
    dim_t = int(shape[3]) if isinstance(shape[3], int) else 256
    return sess, inp.name, dim_f, dim_t


def separate_vocals(audio, sess, inp_name, dim_f, dim_t, sr=44100):
    window = make_window(N_FFT)
    n_bins = N_FFT // 2 + 1
    chunk_size = HOP * (dim_t - 1)
    margin = min(sr, chunk_size // 4)
    stride = chunk_size - 2 * margin
    total_len = audio.shape[1]

    # Pad so every original sample falls inside the center [margin : chunk_size - margin]
    rem = max(0, total_len)
    n_chunks = max(1, int(np.ceil(rem / stride)))
    pad_right = n_chunks * stride + 2 * margin - (total_len + margin)
    padded = np.pad(audio, ((0, 0), (margin, max(0, pad_right))), mode='constant')

    out = np.zeros((2, total_len), dtype=np.float32)
    for idx in range(n_chunks):
        c_start = idx * stride
        chunk = padded[:, c_start:c_start + chunk_size]

        spec_l = stft_1d(chunk[0], N_FFT, HOP, window)
        spec_r = stft_1d(chunk[1], N_FFT, HOP, window)

        # Match exact dim_t frames
        sl = spec_l[:dim_f, :dim_t]
        sr_spec = spec_r[:dim_f, :dim_t]
        if sl.shape[1] < dim_t:
            sl = np.pad(sl, ((0, 0), (0, dim_t - sl.shape[1])))
            sr_spec = np.pad(sr_spec, ((0, 0), (0, dim_t - sr_spec.shape[1])))

        x = np.stack([sl.real, sl.imag, sr_spec.real, sr_spec.imag], axis=0)[None, ...].astype(np.float32)
        y = sess.run(None, {inp_name: x})[0][0]

        full_l = np.zeros((n_bins, dim_t), dtype=np.complex64)
        full_r = np.zeros((n_bins, dim_t), dtype=np.complex64)
        full_l[:dim_f, :] = y[0] + 1j * y[1]
        full_r[:dim_f, :] = y[2] + 1j * y[3]

        rec_l = istft_1d(full_l, chunk_size, N_FFT, HOP, window)
        rec_r = istft_1d(full_r, chunk_size, N_FFT, HOP, window)

        dst_start = idx * stride
        dst_end = min(total_len, dst_start + stride)
        keep = dst_end - dst_start
        if keep > 0:
            out[0, dst_start:dst_end] = rec_l[margin:margin + keep]
            out[1, dst_start:dst_end] = rec_r[margin:margin + keep]

        pct = int(round(((idx + 1) / n_chunks) * 100))
        print(f'  chunk {idx + 1}/{n_chunks} ({pct}%)', flush=True)

    return out * COMPENSATE


def run_self_test(model_path=None):
    sr = 44100
    t = np.arange(sr * 2, dtype=np.float32) / sr
    sig = 0.4 * np.sin(2.0 * np.pi * 440.0 * t) + 0.2 * np.sin(2.0 * np.pi * 880.0 * t)
    window = make_window(N_FFT)
    rec = istft_1d(stft_1d(sig, N_FFT, HOP, window), len(sig), N_FFT, HOP, window)
    err = float(np.max(np.abs(sig - rec)))
    print(f'STFT/ISTFT round-trip max_abs_err={err:.6e}')
    if err >= 1e-4:
        raise AssertionError(f'STFT round-trip error too large: {err}')

    if model_path:
        sess, inp_name, dim_f, dim_t = load_mdx_session(model_path)
        print(f'Loaded model: inp={inp_name}, dim_f={dim_f}, dim_t={dim_t}')
        mix = np.stack([sig, sig * 0.8], axis=0)
        out = separate_vocals(mix, sess, inp_name, dim_f, dim_t, sr=sr)
        if out.shape != mix.shape or not np.all(np.isfinite(out)):
            raise AssertionError(f'Bad ONNX output shape={out.shape} finite={np.all(np.isfinite(out))}')
        print(f'ONNX inference OK: out_shape={out.shape}, peak={float(np.max(np.abs(out))):.4f}')
    print('SELF-TEST OK')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('in_wav', nargs='?')
    parser.add_argument('out_wav', nargs='?')
    parser.add_argument('--model', default=None)
    parser.add_argument('--dry', action='store_true')
    parser.add_argument('--self-test', action='store_true')
    args = parser.parse_args()

    if args.self_test:
        run_self_test(args.model)
        return

    if not args.in_wav or not args.out_wav:
        parser.error('in_wav and out_wav are required unless --self-test is used')

    audio, sr = read_wav_stereo_float(args.in_wav)
    if args.dry:
        vocals = audio
    else:
        if not args.model or not os.path.isfile(args.model):
            raise FileNotFoundError(f'Model not found: {args.model}')
        sess, inp_name, dim_f, dim_t = load_mdx_session(args.model)
        print(f'Separating vocals ({audio.shape[1] / sr:.1f}s @ {sr} Hz, dim_f={dim_f}, dim_t={dim_t})...', flush=True)
        vocals = separate_vocals(audio, sess, inp_name, dim_f, dim_t, sr=sr)

    vocals = trim_and_normalize(vocals, sr)
    write_wav_float(args.out_wav, vocals, sr)
    print(f'Saved vocal stem: {args.out_wav} ({vocals.shape[1] / sr:.2f}s)', flush=True)


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f'ERROR: {exc}', file=sys.stderr)
        sys.exit(1)
