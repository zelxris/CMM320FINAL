const assets = new URL("./vendor/ocr/", import.meta.url);
let library;

function loadLibrary() {
  if (library) return library;
  library = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL("tesseract.min.js", assets).href;
    script.onload = () => resolve(window.Tesseract);
    script.onerror = () => {
      script.remove();
      library = undefined;
      reject(new Error("OCR library unavailable"));
    };
    document.head.append(script);
  });
  return library;
}

export async function recognizeDocument(file, { signal, progress }) {
  let worker;
  let cancelled = false;
  let rejectJob;
  const interrupted = new Promise((_, reject) => { rejectJob = reject; });
  const abort = () => rejectJob(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => rejectJob(new Error("OCR timed out")), 120000);

  async function recognize() {
    const tesseract = await loadLibrary();
    if (cancelled) return;
    worker = await tesseract.createWorker(["tha", "eng"], tesseract.OEM.LSTM_ONLY, {
      workerPath: new URL("worker.min.js", assets).href,
      corePath: new URL("core/", assets).href,
      langPath: new URL("lang", assets).href,
      workerBlobURL: false,
      cacheMethod: "none",
      logger: (event) => { if (!cancelled) progress(event); },
      errorHandler: rejectJob,
    });
    if (cancelled) {
      await worker.terminate();
      return;
    }
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.AUTO });
    const { data } = await worker.recognize(file);
    return data.text.trim();
  }

  try {
    signal.throwIfAborted();
    return await Promise.race([recognize(), interrupted]);
  } finally {
    cancelled = true;
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    if (worker) await worker.terminate();
  }
}
