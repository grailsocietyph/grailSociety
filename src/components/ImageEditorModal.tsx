"use client";

import React, { useState, useRef, useEffect } from "react";
import { X, ZoomIn, ZoomOut, RotateCcw, Check, Loader2, AlertCircle } from "lucide-react";

interface ImageEditorModalProps {
  isOpen: boolean;
  imageSrc: string;
  imageName?: string;
  onClose: () => void;
  onConfirm: (croppedBlob: Blob, filename: string) => void;
}

export default function ImageEditorModal({
  isOpen,
  imageSrc,
  imageName = "product-image.jpg",
  onClose,
  onConfirm,
}: ImageEditorModalProps) {
  const [aspectRatio, setAspectRatio] = useState<"1:1" | "3:4">("1:1");
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isProcessing, setIsProcessing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  const imageRef = useRef<HTMLImageElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Load image safely: local blob: URLs are used directly without fetch; remote R2 URLs are loaded via image-proxy to bypass CORS
  useEffect(() => {
    if (!isOpen || !imageSrc) {
      setIsLoading(false);
      return;
    }

    let isCancelled = false;
    setIsLoading(true);
    setLoadError(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });

    async function loadImage() {
      try {
        let srcToUse = imageSrc;

        if (imageSrc.startsWith("http://") || imageSrc.startsWith("https://")) {
          const proxyUrl = imageSrc.includes("/api/image-proxy")
            ? imageSrc
            : `/api/image-proxy?url=${encodeURIComponent(imageSrc)}`;

          const response = await fetch(proxyUrl);
          if (!response.ok) {
            throw new Error(`Failed to fetch image (status ${response.status})`);
          }
          const blob = await response.blob();
          if (isCancelled) return;

          const url = URL.createObjectURL(blob);
          setObjectUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return url;
          });
          srcToUse = url;
        } else {
          // Local blob: or data: URL (from newly selected local File)
          setObjectUrl((prev) => {
            if (prev && prev !== imageSrc) URL.revokeObjectURL(prev);
            return imageSrc;
          });
        }

        const img = new Image();
        img.src = srcToUse;
        img.onload = () => {
          if (isCancelled) return;
          imageRef.current = img;
          setIsLoading(false);
        };
        img.onerror = () => {
          if (isCancelled) return;
          setIsLoading(false);
          setLoadError("Failed to decode image file.");
        };
      } catch (err: any) {
        if (isCancelled) return;
        console.error("Error loading image for editor:", err);
        setIsLoading(false);
        setLoadError(err.message || "Failed to load image preview.");
      }
    }

    loadImage();

    return () => {
      isCancelled = true;
    };
  }, [isOpen, imageSrc]);

  // Cleanup object URL on unmount
  useEffect(() => {
    return () => {
      if (objectUrl && objectUrl.startsWith("blob:")) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [objectUrl]);

  const handleReset = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setPan({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      setIsDragging(true);
      setDragStart({ x: e.touches[0].clientX - pan.x, y: e.touches[0].clientY - pan.y });
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isDragging || e.touches.length !== 1) return;
    setPan({
      x: e.touches[0].clientX - dragStart.x,
      y: e.touches[0].clientY - dragStart.y,
    });
  };

  const handleTouchEnd = () => {
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    setZoom((prev) => Math.max(1, Math.min(3, prev + delta)));
  };

  const handleConfirm = async () => {
    if (!imageRef.current || !containerRef.current) return;
    setIsProcessing(true);

    try {
      const img = imageRef.current;
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("No canvas context");

      const exportWidth = 1200;
      const exportHeight = aspectRatio === "1:1" ? 1200 : 1600;

      canvas.width = exportWidth;
      canvas.height = exportHeight;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      if (imageSrc.endsWith(".png") || imageSrc.includes("image/png")) {
        ctx.clearRect(0, 0, exportWidth, exportHeight);
      } else {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, exportWidth, exportHeight);
      }

      const containerW = containerRef.current.clientWidth || 300;
      const containerH = containerRef.current.clientHeight || 300;

      const scaleX = exportWidth / containerW;
      const scaleY = exportHeight / containerH;

      ctx.save();
      ctx.translate(exportWidth / 2 + pan.x * scaleX, exportHeight / 2 + pan.y * scaleY);
      ctx.scale(zoom, zoom);

      const imgAspect = img.width / img.height;
      const containerAspect = containerW / containerH;
      let drawW = containerW;
      let drawH = containerH;

      if (imgAspect > containerAspect) {
        drawH = containerW / imgAspect;
      } else {
        drawW = containerH * imgAspect;
      }

      ctx.drawImage(
        img,
        -drawW / 2 * scaleX,
        -drawH / 2 * scaleY,
        drawW * scaleX,
        drawH * scaleY
      );
      ctx.restore();

      canvas.toBlob(
        (blob) => {
          setIsProcessing(false);
          if (blob) {
            onConfirm(blob, imageName);
          } else {
            alert("Failed to process image.");
          }
        },
        imageSrc.endsWith(".png") ? "image/png" : "image/jpeg",
        0.92
      );
    } catch (err) {
      console.error("Image editing error:", err);
      setIsProcessing(false);
      alert("Failed to crop image.");
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs font-helvetica">
      <div className="relative bg-white w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 bg-neutral-50 shrink-0">
          <h3 className="text-base font-bold text-neutral-900">Crop, Zoom & Reposition Image</h3>
          <button
            onClick={onClose}
            className="p-1.5 text-neutral-500 hover:text-black hover:bg-neutral-200/60 rounded-full transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 flex flex-col items-center gap-6 overflow-y-auto flex-1">
          {/* Aspect Ratio Selector */}
          <div className="flex items-center gap-2 bg-neutral-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setAspectRatio("1:1")}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                aspectRatio === "1:1" ? "bg-white text-black shadow-xs" : "text-neutral-600 hover:text-black"
              }`}
            >
              1:1 Square (Product Cards)
            </button>
            <button
              type="button"
              onClick={() => setAspectRatio("3:4")}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                aspectRatio === "3:4" ? "bg-white text-black shadow-xs" : "text-neutral-600 hover:text-black"
              }`}
            >
              3:4 Portrait (Product Detail)
            </button>
          </div>

          {/* Editor Viewport Container */}
          <div
            ref={containerRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onWheel={handleWheel}
            className={`relative overflow-hidden bg-neutral-900 rounded-2xl shadow-inner cursor-grab active:cursor-grabbing select-none border border-neutral-800 ${
              aspectRatio === "1:1" ? "w-72 h-72 sm:w-80 sm:h-80" : "w-64 h-[21.33rem] sm:w-72 sm:h-96"
            }`}
          >
            {isLoading ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-neutral-400 text-xs">
                <Loader2 className="h-6 w-6 animate-spin text-white" />
                <span>Loading image preview...</span>
              </div>
            ) : loadError ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center gap-2 text-red-400 text-xs">
                <AlertCircle className="h-6 w-6 text-red-500" />
                <span>{loadError}</span>
              </div>
            ) : objectUrl && imageRef.current ? (
              <div
                className="absolute inset-0 flex items-center justify-center pointer-events-none"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transition: isDragging ? "none" : "transform 0.1s ease-out",
                }}
              >
                <img
                  src={objectUrl}
                  alt="Crop preview"
                  className="max-w-none object-contain select-none"
                  style={{
                    maxHeight: aspectRatio === "1:1" ? "320px" : "384px",
                    maxWidth: aspectRatio === "1:1" ? "320px" : "288px",
                  }}
                  draggable={false}
                />
              </div>
            ) : null}

            {/* Grid Overlay / Crop Frame Guide */}
            <div className="absolute inset-0 border-2 border-white/40 pointer-events-none grid grid-cols-3 grid-rows-3">
              <div className="border-r border-b border-white/20"></div>
              <div className="border-r border-b border-white/20"></div>
              <div className="border-b border-white/20"></div>
              <div className="border-r border-b border-white/20"></div>
              <div className="border-r border-b border-white/20"></div>
              <div className="border-b border-white/20"></div>
              <div className="border-r border-white/20"></div>
              <div className="border-r border-white/20"></div>
              <div></div>
            </div>
          </div>

          <p className="text-xs text-neutral-500 text-center">
            Drag to reposition image • Use scroll or slider to zoom
          </p>

          {/* Zoom Slider Controls */}
          <div className="flex items-center gap-4 w-full max-w-sm px-4">
            <ZoomOut className="h-4 w-4 text-neutral-500 shrink-0" />
            <input
              type="range"
              min="1"
              max="3"
              step="0.05"
              value={zoom}
              onChange={(e) => setZoom(parseFloat(e.target.value))}
              className="w-full accent-black cursor-pointer"
            />
            <ZoomIn className="h-4 w-4 text-neutral-500 shrink-0" />
            <button
              type="button"
              onClick={handleReset}
              className="p-2 text-neutral-600 hover:text-black bg-neutral-100 hover:bg-neutral-200 rounded-xl transition-colors cursor-pointer shrink-0"
              title="Reset framing"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-neutral-200 bg-neutral-50 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            disabled={isProcessing}
            onClick={onClose}
            className="px-4 py-2.5 text-xs font-medium text-neutral-600 hover:text-black rounded-xl cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isProcessing || isLoading || Boolean(loadError)}
            onClick={handleConfirm}
            className="px-5 py-2.5 bg-black text-white text-xs font-semibold rounded-xl hover:bg-neutral-800 disabled:opacity-50 cursor-pointer flex items-center gap-2 transition-colors shadow-sm"
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Processing...</span>
              </>
            ) : (
              <>
                <Check className="h-4 w-4 text-emerald-400" />
                <span>Apply Crop</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
