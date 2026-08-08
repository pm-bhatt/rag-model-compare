'use client';

import { useState, useRef, DragEvent, useEffect } from 'react';
import { ProcessingProgressIndicator } from './ProcessingProgressIndicator';
import { ProcessingEvent, PipelineType } from '@/types/processing-events';
import { RagUploadResult } from './RagUploadResult';
import { HybridUploadResult } from './HybridUploadResult';
import { StreamingProgressData } from '@/components/tabs/IngestTab';
import { useFilter } from '@/contexts/FilterContext';
import { Spinner } from '../ui/Spinner';
import { ALLOWED_UPLOAD_EXTENSIONS, UPLOAD_ACCEPT_ATTRIBUTE } from '@/lib/constants/upload-extensions';

interface UploadStatus {
  status: 'idle' | 'uploading' | 'processing' | 'success' | 'partial' | 'error';
  message?: string;
  ragStatus?: 'success' | 'error';
  ragChunks?: number;
  ragTokens?: number;
  ragIndexTime?: number;
  ragProcessedText?: string;
  ragError?: string;
  directStatus?: 'success' | 'error';
  directTokens?: number;
  directLoadTime?: number;
  directWarnings?: string[];
  directProcessedText?: string;
  directError?: string;
  hasImages?: boolean;
  imageCount?: number;
  fileSize?: number;
}

export interface UploadResultData {
  ragStatus?: 'success' | 'error';
  ragChunks?: number;
  ragTokens?: number;
  ragIndexTime?: number;
  ragProcessedText?: string;
  ragError?: string;
  directStatus?: 'success' | 'error';
  directTokens?: number;
  directLoadTime?: number;
  directWarnings?: string[];
  directProcessedText?: string;
  directError?: string;
  hasImages?: boolean;
  imageCount?: number;
  fileSize?: number;
}

interface DocumentUploadProps {
  onUploadComplete?: (documentId: string) => void;
  onUploadResult?: (result: UploadResultData) => void;
  onUploadStart?: () => void;
  onStreamingProgressChange?: (progress: StreamingProgressData | null) => void;
}

interface FileStatus {
  file: File;
  status: 'pending' | 'processing' | 'success' | 'partial' | 'error';
  error?: string;
  ragStatus?: 'success' | 'error';
  directStatus?: 'success' | 'error';
}

export function DocumentUpload({
  onUploadComplete,
  onUploadResult,
  onUploadStart,
  onStreamingProgressChange
}: DocumentUploadProps) {
  // Get current filter from context
  const { currentFilter } = useFilter();
  
  const [files, setFiles] = useState<File[]>([]);
  const [uploadMode, setUploadMode] = useState<'single' | 'folder'>('single');
  const [isDragging, setIsDragging] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>({ status: 'idle' });
  const [isUploading, setIsUploading] = useState(false);
  const [fileStatuses, setFileStatuses] = useState<FileStatus[]>([]);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [skippedFiles, setSkippedFiles] = useState<string[]>([]);
  const [concurrency, setConcurrency] = useState<1 | 2 | 3 | 4>(4);
  
  // Streaming upload state - now managed by parent
  const [streamingProgress, setStreamingProgress] = useState<StreamingProgressData | null>(null);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Helper function to validate file types
  const isValidFileType = (file: File): boolean => {
    return ALLOWED_UPLOAD_EXTENSIONS.some(ext => file.name.toLowerCase().endsWith(ext));
  };

  // Helper function to format file sizes
  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  };

  // Cleanup EventSource and AbortController on unmount
  useEffect(() => {
    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, []);

  // Cancel upload handler
  const handleCancelUpload = () => {
    console.log('🛑 User cancelled upload');
    
    // Abort any ongoing fetch requests
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    
    // Close any EventSource connections
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    
    // Reset upload state
    setIsUploading(false);
    setUploadStatus({
      status: 'error',
      message: 'Upload cancelled by user'
    });
    
    // Clear streaming progress
    setStreamingProgress(null);
    
    // Reset file statuses
    setFileStatuses([]);
  };

  // Notify parent of streaming progress changes
  useEffect(() => {
    if (onStreamingProgressChange) {
      onStreamingProgressChange(streamingProgress);
    }
  }, [streamingProgress, onStreamingProgressChange]);

  // Upload single file with streaming progress
  const uploadSingleFileWithStreaming = async (file: File): Promise<void> => {
    return new Promise((resolve, reject) => {
      // Initialize streaming progress
      setStreamingProgress({
        isActive: true,
        filename: file.name,
        ragProgress: {
          status: 'idle',
          events: [],
        },
        directProgress: {
          status: 'idle',
          events: [],
        },
      });

      // Create FormData
      const formData = new FormData();
      formData.append('file', file);
      // Only append filterId if a filter is selected (filters are now optional)
      if (currentFilter) {
        formData.append('filterId', currentFilter.id);
      }

      // Create AbortController for this upload
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      // Use fetch to POST the file, then connect EventSource
      fetch('/api/rag-comparison/upload-stream', {
        method: 'POST',
        body: formData,
        signal: abortController.signal,
      })
        .then(response => {
          if (!response.ok) {
            throw new Error(`Upload failed: ${response.statusText}`);
          }

          // Get the response as a stream
          const reader = response.body?.getReader();
          const decoder = new TextDecoder();

          if (!reader) {
            throw new Error('No response body');
          }

          let buffer = '';
          let ragResult: any = null;
          let directResult: any = null;
          let ragCompleted = false;
          let directCompleted = false;

          const processStream = async () => {
            try {
              while (true) {
                const { done, value } = await reader.read();
                
                if (done) {
                  // Stream complete - check if both pipelines finished
                  if (ragCompleted || directCompleted) {
                    // Use documentId from backend (whichever pipeline completed successfully)
                    const documentId = ragResult?.documentId || directResult?.documentId || `doc-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
                    
                    // Create upload result data
                    const uploadResultData: UploadResultData = {
                      ragStatus: ragCompleted && ragResult?.success ? 'success' : 'error',
                      ragChunks: ragResult?.chunkCount,
                      ragTokens: ragResult?.tokenCount,
                      ragIndexTime: ragResult?.indexTime,
                      ragProcessedText: ragResult?.processedText,
                      ragError: ragResult?.error,
                      directStatus: directCompleted && directResult?.success ? 'success' : 'error',
                      directTokens: directResult?.tokenCount,
                      directLoadTime: directResult?.loadTime,
                      directWarnings: directResult?.warnings,
                      directProcessedText: directResult?.processedText,
                      directError: directResult?.error,
                      hasImages: directResult?.hasImages,
                      imageCount: directResult?.imageCount,
                      fileSize: file.size,
                    };

                    const ragSuccess = ragCompleted && ragResult?.success;
                    const directSuccess = directCompleted && directResult?.success;

                    // Call callbacks
                    if (onUploadComplete && (ragSuccess || directSuccess)) {
                      onUploadComplete(documentId);
                    }
                    if (onUploadResult) {
                      onUploadResult(uploadResultData);
                    }

                    // Update upload status
                    setUploadStatus({
                      status: ragSuccess && directSuccess ? 'success' : ragSuccess || directSuccess ? 'partial' : 'error',
                      message: ragSuccess && directSuccess
                        ? 'File processed successfully!'
                        : ragSuccess || directSuccess
                        ? 'File partially processed'
                        : 'File processing failed',
                      ...uploadResultData,
                    });
                    
                    // Mark streaming as inactive but keep the progress data for display
                    setStreamingProgress(prev => prev ? {
                      ...prev,
                      isActive: false,
                    } : prev);
                  }
                  
                  resolve();
                  break;
                }

                // Decode chunk and add to buffer
                buffer += decoder.decode(value, { stream: true });

                // Process complete lines
                const lines = buffer.split('\n');
                buffer = lines.pop() || ''; // Keep incomplete line in buffer

                for (const line of lines) {
                  if (line.startsWith('data: ')) {
                    try {
                      const data = JSON.parse(line.slice(6));
                      
                      // Handle different event types
                      if (data.type === 'processing_event') {
                        const pipeline = data.pipeline as PipelineType;
                        const event = data.event as ProcessingEvent;
                        
                        setStreamingProgress(prev => {
                          if (!prev) return prev;
                          
                          if (pipeline === PipelineType.RAG) {
                            // Check if event already exists (same ID), update it; otherwise append
                            const currentEvents = prev.ragProgress.events || [];
                            const existingIndex = currentEvents.findIndex(e => e.id === event.id);
                            const updatedEvents = existingIndex >= 0
                              ? currentEvents.map((e, i) => i === existingIndex ? event : e)
                              : [...currentEvents, event];
                            
                            return {
                              ...prev,
                              ragProgress: {
                                ...prev.ragProgress,
                                status: 'processing',
                                currentOperation: event.operationName,
                                events: updatedEvents,
                              },
                            };
                          } else if (pipeline === PipelineType.DIRECT_A) {
                            // Check if event already exists (same ID), update it; otherwise append
                            const currentEvents = prev.directProgress.events || [];
                            const existingIndex = currentEvents.findIndex(e => e.id === event.id);
                            const updatedEvents = existingIndex >= 0
                              ? currentEvents.map((e, i) => i === existingIndex ? event : e)
                              : [...currentEvents, event];
                            
                            return {
                              ...prev,
                              directProgress: {
                                ...prev.directProgress,
                                status: 'processing',
                                currentOperation: event.operationName,
                                events: updatedEvents,
                              },
                            };
                          }
                          return prev;
                        });
                      } else if (data.type === 'pipeline_complete') {
                        const pipeline = data.pipeline as PipelineType;
                        const result = data.result;
                        
                        if (pipeline === PipelineType.RAG) {
                          ragResult = result;
                          ragCompleted = true;
                          setStreamingProgress(prev => prev ? {
                            ...prev,
                            ragProgress: {
                              ...prev.ragProgress,
                              status: 'complete',
                              result,
                            },
                          } : prev);
                        } else if (pipeline === PipelineType.DIRECT_A) {
                          directResult = result;
                          directCompleted = true;
                          console.log('[DocumentUpload] Direct pipeline complete, result:', {
                            hasProcessedText: !!result.processedText,
                            processedTextLength: result.processedText?.length,
                            processedTextPreview: result.processedText?.substring(0, 100)
                          });
                          setStreamingProgress(prev => prev ? {
                            ...prev,
                            directProgress: {
                              ...prev.directProgress,
                              status: 'complete',
                              result,
                            },
                          } : prev);
                        }
                      } else if (data.type === 'pipeline_error') {
                        const pipeline = data.pipeline as PipelineType;
                        const error = data.error;
                        
                        if (pipeline === PipelineType.RAG) {
                          ragCompleted = true;
                          ragResult = { success: false, error };
                          setStreamingProgress(prev => prev ? {
                            ...prev,
                            ragProgress: {
                              ...prev.ragProgress,
                              status: 'error',
                              error,
                            },
                          } : prev);
                        } else if (pipeline === PipelineType.DIRECT_A) {
                          directCompleted = true;
                          directResult = { success: false, error };
                          setStreamingProgress(prev => prev ? {
                            ...prev,
                            directProgress: {
                              ...prev.directProgress,
                              status: 'error',
                              error,
                            },
                          } : prev);
                        }
                      } else if (data.type === 'error') {
                        throw new Error(data.error);
                      }
                    } catch (parseError) {
                      console.error('Error parsing SSE data:', parseError);
                    }
                  }
                }
              }
            } catch (error) {
              console.error('Stream processing error:', error);
              reject(error);
            }
          };

          processStream();
        })
        .catch(error => {
          // Check if error is due to abort
          if (error.name === 'AbortError') {
            console.log('Upload aborted by user');
            setStreamingProgress(null);
            reject(new Error('Upload cancelled'));
          } else {
            console.error('Upload error:', error);
            setStreamingProgress(prev => prev ? {
              ...prev,
              ragProgress: { ...prev.ragProgress, status: 'error', error: error.message },
              directProgress: { ...prev.directProgress, status: 'error', error: error.message },
            } : prev);
            reject(error);
          }
        });
    });
  };

  // Recursive folder traversal for drag & drop
  const traverseDirectory = async (
    entry: FileSystemDirectoryEntry,
    path: string = ''
  ): Promise<File[]> => {
    const collectedFiles: File[] = [];
    const reader = entry.createReader();
    
    const readEntries = (): Promise<FileSystemEntry[]> => {
      return new Promise((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
    };
    
    let entries = await readEntries();
    
    while (entries.length > 0) {
      for (const entry of entries) {
        const fullPath = path ? `${path}/${entry.name}` : entry.name;
        
        if (entry.isDirectory) {
          const subFiles = await traverseDirectory(
            entry as FileSystemDirectoryEntry,
            fullPath
          );
          collectedFiles.push(...subFiles);
        } else if (entry.isFile) {
          const fileEntry = entry as FileSystemFileEntry;
          const file = await new Promise<File>((resolve, reject) => {
            fileEntry.file(resolve, reject);
          });
          
          if (isValidFileType(file)) {
            // Preserve folder structure
            Object.defineProperty(file, 'webkitRelativePath', {
              value: fullPath,
              writable: false,
              configurable: true
            });
            collectedFiles.push(file);
          }
        }
      }
      entries = await readEntries();
    }
    
    return collectedFiles;
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    setFileStatuses([]);
    setIsUploading(false);
    
    const items = Array.from(e.dataTransfer.items);
    const collectedFiles: File[] = [];
    
    for (const item of items) {
      if (item.kind === 'file') {
        const entry = item.webkitGetAsEntry();
        if (entry) {
          if (entry.isDirectory) {
            const dirFiles = await traverseDirectory(
              entry as FileSystemDirectoryEntry
            );
            collectedFiles.push(...dirFiles);
          } else {
            const file = item.getAsFile();
            if (file && isValidFileType(file)) {
              collectedFiles.push(file);
            }
          }
        }
      }
    }
    
    if (collectedFiles.length > 0) {
      setFiles(collectedFiles);
      setUploadStatus({ status: 'idle' });
    } else {
      setUploadStatus({
        status: 'error',
        message: 'No valid files found. Please upload supported file types (TXT, MD, PDF, DOCX, DOC)'
      });
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileStatuses([]);
    setIsUploading(false);
    const selectedFiles = e.target.files;
    if (selectedFiles && selectedFiles.length > 0) {
      const fileArray = Array.from(selectedFiles).filter(isValidFileType);
      if (fileArray.length > 0) {
        setFiles(fileArray);
        setUploadStatus({ status: 'idle' });
      } else {
        setUploadStatus({
          status: 'error',
          message: 'No valid files selected. Please upload supported file types (TXT, MD, PDF, DOCX, DOC)'
        });
      }
    }
  };

  // Upload a single file and return the result
  const uploadSingleFile = async (
    file: File,
    index: number,
    sharedDocumentId?: string,
    _skipRAG: boolean = false
  ): Promise<any> => {
    // Mark as processing
    setFileStatuses(prev => {
      const updated = [...prev];
      updated[index] = { ...updated[index], status: 'processing' };
      return updated;
    });

    return new Promise((resolve, reject) => {
      // Check if filter is selected
      if (!currentFilter) {
        reject(new Error('No knowledge filter selected'));
        return;
      }

      const formData = new FormData();
      formData.append('file', file);
      formData.append('filterId', currentFilter.id);
      
      // Pass shared document ID for multi-file uploads
      if (sharedDocumentId) {
        formData.append('documentId', sharedDocumentId);
        formData.append('isMultiFile', 'true');
      }

      // Use the SSE-based upload-stream endpoint
      // Note: Multi-file uploads share the same AbortController
      fetch('/api/rag-comparison/upload-stream', {
        method: 'POST',
        body: formData,
        signal: abortControllerRef.current?.signal,
      })
        .then(response => {
          if (!response.ok) {
            throw new Error(`Upload failed: ${response.statusText}`);
          }

          // Get the response as a stream
          const reader = response.body?.getReader();
          const decoder = new TextDecoder();

          if (!reader) {
            throw new Error('No response body');
          }

          let buffer = '';
          let ragResult: any = null;
          let directResult: any = null;
          let ragCompleted = false;
          let directCompleted = false;

          const processStream = async () => {
            try {
              while (true) {
                const { done, value } = await reader.read();
                
                if (done) {
                  // Stream complete - check if both pipelines finished
                  if (ragCompleted || directCompleted) {
                    // Use documentId from backend (whichever pipeline completed successfully)
                    const documentId = ragResult?.documentId || directResult?.documentId || `doc-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
                    
                    // Build result object for multi-file upload
                    const result = {
                      filename: file.name,
                      relativePath: (file as any).webkitRelativePath || file.name,
                      documentId: documentId,
                      hasImages: directResult?.hasImages,
                      imageCount: directResult?.imageCount,
                      rag: {
                        status: ragCompleted && ragResult?.success ? 'success' : 'error',
                        chunkCount: ragResult?.chunkCount,
                        tokenCount: ragResult?.tokenCount,
                        indexTime: ragResult?.indexTime,
                        processedText: ragResult?.processedText,
                        error: ragResult?.error
                      },
                      direct: {
                        status: directCompleted && directResult?.success ? 'success' : 'error',
                        tokenCount: directResult?.tokenCount,
                        loadTime: directResult?.loadTime,
                        warnings: directResult?.warnings,
                        processedText: directResult?.processedText,
                        error: directResult?.error
                      }
                    };

                    resolve(result);
                  } else {
                    reject(new Error('Both pipelines failed'));
                  }
                  
                  break;
                }

                // Decode chunk and add to buffer
                buffer += decoder.decode(value, { stream: true });

                // Process complete lines
                const lines = buffer.split('\n');
                buffer = lines.pop() || ''; // Keep incomplete line in buffer

                for (const line of lines) {
                  if (line.startsWith('data: ')) {
                    try {
                      const data = JSON.parse(line.slice(6));
                      
                      // Handle different event types
                      if (data.type === 'processing_event') {
                        const pipeline = data.pipeline as PipelineType;
                        const event = data.event as ProcessingEvent;
                        
                        setStreamingProgress(prev => {
                          if (!prev) return prev;
                          
                          if (pipeline === PipelineType.RAG) {
                            // Check if event already exists (same ID), update it; otherwise append
                            const currentEvents = prev.ragProgress.events || [];
                            const existingIndex = currentEvents.findIndex(e => e.id === event.id);
                            const updatedEvents = existingIndex >= 0
                              ? currentEvents.map((e, i) => i === existingIndex ? event : e)
                              : [...currentEvents, event];
                            
                            return {
                              ...prev,
                              ragProgress: {
                                ...prev.ragProgress,
                                status: 'processing',
                                currentOperation: event.operationName,
                                events: updatedEvents,
                              },
                            };
                          } else if (pipeline === PipelineType.DIRECT_A) {
                            // Check if event already exists (same ID), update it; otherwise append
                            const currentEvents = prev.directProgress.events || [];
                            const existingIndex = currentEvents.findIndex(e => e.id === event.id);
                            const updatedEvents = existingIndex >= 0
                              ? currentEvents.map((e, i) => i === existingIndex ? event : e)
                              : [...currentEvents, event];
                            
                            return {
                              ...prev,
                              directProgress: {
                                ...prev.directProgress,
                                status: 'processing',
                                currentOperation: event.operationName,
                                events: updatedEvents,
                              },
                            };
                          }
                          return prev;
                        });
                      } else if (data.type === 'pipeline_complete') {
                        const pipeline = data.pipeline as PipelineType;
                        const result = data.result;
                        
                        if (pipeline === PipelineType.RAG) {
                          ragResult = result;
                          ragCompleted = true;
                          setStreamingProgress(prev => prev ? {
                            ...prev,
                            ragProgress: {
                              ...prev.ragProgress,
                              status: 'complete',
                              result,
                            },
                          } : prev);
                        } else if (pipeline === PipelineType.DIRECT_A) {
                          directResult = result;
                          directCompleted = true;
                          setStreamingProgress(prev => prev ? {
                            ...prev,
                            directProgress: {
                              ...prev.directProgress,
                              status: 'complete',
                              result,
                            },
                          } : prev);
                        }
                      } else if (data.type === 'pipeline_error') {
                        const pipeline = data.pipeline as PipelineType;
                        const error = data.error;
                        
                        if (pipeline === PipelineType.RAG) {
                          ragCompleted = true;
                          ragResult = { success: false, error };
                          setStreamingProgress(prev => prev ? {
                            ...prev,
                            ragProgress: {
                              ...prev.ragProgress,
                              status: 'error',
                              error,
                            },
                          } : prev);
                        } else if (pipeline === PipelineType.DIRECT_A) {
                          directCompleted = true;
                          directResult = { success: false, error };
                          setStreamingProgress(prev => prev ? {
                            ...prev,
                            directProgress: {
                              ...prev.directProgress,
                              status: 'error',
                              error,
                            },
                          } : prev);
                        }
                      } else if (data.type === 'error') {
                        throw new Error(data.error);
                      }
                    } catch (parseError) {
                      console.error('Error parsing SSE data:', parseError);
                    }
                  }
                }
              }
            } catch (error) {
              console.error('Stream processing error:', error);
              reject(error);
            }
          };

          processStream();
        })
        .catch(error => {
          console.error('Upload error:', error);
          reject(error);
        });
    });
  };

  // Update file status based on upload result
  const updateFileStatus = (
    index: number,
    status: 'pending' | 'processing' | 'success' | 'partial' | 'error',
    result?: any
  ) => {
    setFileStatuses(prev => {
      const updated = [...prev];

      if (status === 'success' && result) {
        const ragSuccess = result.rag?.status === 'success';
        const directSuccess = result.direct?.status === 'success';

        if (ragSuccess && directSuccess) {
          updated[index] = {
            ...updated[index],
            status: 'success',
            ragStatus: result.rag?.status,
            directStatus: result.direct?.status
          };
        } else if (ragSuccess || directSuccess) {
          updated[index] = {
            ...updated[index],
            status: 'partial',
            ragStatus: result.rag?.status,
            directStatus: result.direct?.status,
            error: `${!ragSuccess ? 'RAG' : 'Direct'} pipeline failed`
          };
        } else {
          updated[index] = {
            ...updated[index],
            status: 'error',
            ragStatus: result.rag?.status,
            directStatus: result.direct?.status,
            error: result.rag?.error || result.direct?.error || 'Both pipelines failed'
          };
        }
      } else if (status === 'error' && result?.error) {
        updated[index] = {
          ...updated[index],
          status: 'error',
          error: result.error
        };
      } else {
        updated[index] = { ...updated[index], status };
      }

      return updated;
    });
  };

  // Upload files in parallel with concurrency limit
  const uploadFilesInParallel = async (files: File[], concurrencyLimit: number = concurrency, filesToSkipRAG: string[] = []) => {
    const results: any[] = [];
    let successCount = 0;
    let partialCount = 0;
    let errorCount = 0;
    let firstSuccessfulDocumentId: string | null = null;
    let firstSuccessfulResult: any = null;

    // For multi-file uploads, generate a shared document ID for Direct pipeline
    const sharedDocumentId = files.length > 1
      ? `batch-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
      : undefined;

    // Initialize streaming progress for multi-file uploads
    setStreamingProgress({
      isActive: true,
      filename: `Processing ${files.length} files...`,
      ragProgress: {
        status: 'processing',
        currentOperation: 'Starting batch upload...',
        events: [],
      },
      directProgress: {
        status: 'processing',
        currentOperation: 'Starting batch upload...',
        events: [],
      },
    });

    // Process files in batches of 'concurrencyLimit'
    for (let i = 0; i < files.length; i += concurrencyLimit) {
      const batch = files.slice(i, i + concurrencyLimit);

      // Update progress to show current batch
      setStreamingProgress(prev => prev ? {
        ...prev,
        filename: `Processing file ${i + 1}-${Math.min(i + batch.length, files.length)} of ${files.length}...`,
      } : prev);

      // Upload batch in parallel, passing shared document ID for multi-file uploads
      const batchPromises = batch.map((file, batchIndex) => {
        const fileIndex = i + batchIndex;
        const shouldSkipRAG = filesToSkipRAG.includes(file.name);
        
        // Update progress to show current file being processed
        setStreamingProgress(prev => prev ? {
          ...prev,
          filename: `Processing ${file.name} (${fileIndex + 1} of ${files.length})...`,
        } : prev);
        
        return uploadSingleFile(file, fileIndex, sharedDocumentId, shouldSkipRAG);
      });

      const batchResults = await Promise.allSettled(batchPromises);

      // Process results
      batchResults.forEach((result, batchIndex) => {
        const fileIndex = i + batchIndex;
        if (result.status === 'fulfilled') {
          results.push(result.value);
          updateFileStatus(fileIndex, 'success', result.value);
          
          // Count success types
          const ragSuccess = result.value.rag?.status === 'success';
          const directSuccess = result.value.direct?.status === 'success';
          
          if (ragSuccess && directSuccess) {
            successCount++;
            // Store first successful upload for callbacks
            if (!firstSuccessfulDocumentId) {
              firstSuccessfulDocumentId = result.value.documentId;
              firstSuccessfulResult = result.value;
            }
          } else if (ragSuccess || directSuccess) {
            partialCount++;
            // Store first partial success for callbacks if no full success yet
            if (!firstSuccessfulDocumentId) {
              firstSuccessfulDocumentId = result.value.documentId;
              firstSuccessfulResult = result.value;
            }
          } else {
            errorCount++;
          }
        } else {
          errorCount++;
          updateFileStatus(fileIndex, 'error', { error: result.reason.message });
        }
      });
    }

    // Aggregate results for multi-file uploads
    let aggregatedResult = null;
    if (results.length > 0) {
      // Combine processed text from all files with separators
      const ragProcessedTexts = results
        .filter(r => r.rag?.processedText)
        .map(r => `=== ${r.filename} ===\n${r.rag?.processedText}`)
        .join('\n\n');
      
      const directProcessedTexts = results
        .filter(r => r.direct?.processedText)
        .map(r => `=== ${r.filename} ===\n${r.direct?.processedText}`)
        .join('\n\n');

      // For batch uploads with shared document ID, the LAST file contains the TOTAL token count
      // for all files combined (accumulated). Don't sum them up or we'll get inflated counts!
      const lastResult = results[results.length - 1];
      
      // Use the last file's token count for Direct (it contains the cumulative total)
      // For RAG, we still sum because each file is indexed separately
      const directTokenCount = lastResult.direct?.tokenCount || 0;
      const ragTokenCount = results.reduce((sum, r) => sum + (r.rag?.tokenCount || 0), 0);

      aggregatedResult = {
        documentId: firstSuccessfulDocumentId,
        filename: `${files.length} files`,
        hasImages: results.some(r => r.hasImages),
        imageCount: results.reduce((sum, r) => sum + (r.imageCount || 0), 0),
        fileSize: files.reduce((sum, file) => sum + file.size, 0),
        rag: {
          status: results.some(r => r.rag?.status === 'success') ? 'success' : 'error',
          chunkCount: results.reduce((sum, r) => sum + (r.rag?.chunkCount || 0), 0),
          tokenCount: ragTokenCount,
          indexTime: results.reduce((sum, r) => sum + (r.rag?.indexTime || 0), 0),
          processedText: ragProcessedTexts || undefined,
          error: results.filter(r => r.rag?.error).map(r => r.rag?.error).join('; ') || undefined
        },
        direct: {
          status: results.some(r => r.direct?.status === 'success') ? 'success' : 'error',
          tokenCount: directTokenCount, // Use last file's cumulative count, not sum!
          loadTime: results.reduce((sum, r) => sum + (r.direct?.loadTime || 0), 0),
          withinLimit: results.every(r => r.direct?.withinLimit !== false),
          warnings: results.flatMap(r => r.direct?.warnings || []),
          processedText: directProcessedTexts || undefined,
          error: results.filter(r => r.direct?.error).map(r => r.direct?.error).join('; ') || undefined
        }
      };
    }

    return {
      results,
      successCount,
      partialCount,
      errorCount,
      firstSuccessfulDocumentId,
      firstSuccessfulResult,
      aggregatedResult
    };
  };

  // Check if a filename already exists in OpenSearch
  const checkFilenameExists = async (filename: string): Promise<boolean> => {
    try {
      const response = await fetch(`/api/rag-comparison/check-filename?filename=${encodeURIComponent(filename)}`);
      if (!response.ok) {
        console.error(`Failed to check filename: ${response.statusText}`);
        return false; // If check fails, assume file doesn't exist to allow upload
      }
      const data = await response.json();
      return data.exists;
    } catch (error) {
      console.error('Error checking filename:', error);
      return false; // If check fails, assume file doesn't exist to allow upload
    }
  };

  // Check all filenames for existence before uploading
  const checkFilenamesInParallel = async (files: File[]): Promise<{ filesToSkipRAG: string[] }> => {
    const filesToSkipRAG: string[] = [];

    // Check all files in parallel
    const checkPromises = files.map(async (file) => {
      const exists = await checkFilenameExists(file.name);
      return { file, exists };
    });

    const results = await Promise.all(checkPromises);

    // Mark files for RAG skipping based on overwrite setting
    for (const { file, exists } of results) {
      if (exists && !overwriteExisting) {
        filesToSkipRAG.push(file.name);
      }
    }

    return { filesToSkipRAG };
  };

  const handleUpload = async () => {
    if (files.length === 0) return;

    // Call onUploadStart to clear previous query results
    if (onUploadStart) {
      onUploadStart();
    }

    setIsUploading(true);
    setSkippedFiles([]);
    setUploadStatus({ status: 'uploading', message: `Checking files...` });

    // Create AbortController for this upload session
    abortControllerRef.current = new AbortController();

    try {
      // For single file uploads, use streaming
      if (files.length === 1) {
        setUploadStatus({ status: 'uploading', message: 'Starting upload...' });
        
        try {
          await uploadSingleFileWithStreaming(files[0]);
        } catch (error) {
          setUploadStatus({
            status: 'error',
            message: error instanceof Error ? error.message : 'Upload failed',
          });
        } finally {
          setIsUploading(false);
        }
        return;
      }

      // For multi-file uploads, use the existing batch upload logic
      // Check for existing filenames first
      const { filesToSkipRAG } = await checkFilenamesInParallel(files);
      
      // Update skipped files state (files that will skip RAG but still process Direct)
      setSkippedFiles(filesToSkipRAG);

      // Show upload status with skipped RAG count if any
      const uploadMessage = filesToSkipRAG.length > 0
        ? `Uploading ${files.length} file${files.length > 1 ? 's' : ''} (${filesToSkipRAG.length} skipping RAG indexing)...`
        : `Uploading ${files.length} file${files.length > 1 ? 's' : ''}...`;
      
      setUploadStatus({ status: 'uploading', message: uploadMessage });

      // Initialize file statuses for all files
      const initialStatuses: FileStatus[] = files.map(file => ({
        file,
        status: 'pending' as const,
      }));
      setFileStatuses(initialStatuses);

      // Upload all files, passing skipRAG info
      const {
        successCount,
        partialCount,
        firstSuccessfulDocumentId,
        firstSuccessfulResult,
        aggregatedResult
      } = await uploadFilesInParallel(files, concurrency, filesToSkipRAG);

      // Determine overall status
      const skippedRAGCount = filesToSkipRAG.length;
      const totalFiles = files.length;
      let overallStatus: 'success' | 'partial' | 'error';
      let message: string;

      if (successCount === totalFiles && totalFiles > 0) {
        overallStatus = 'success';
        message = `All ${totalFiles} file${totalFiles > 1 ? 's' : ''} processed successfully!`;
        if (skippedRAGCount > 0) {
          message += ` (${skippedRAGCount} file${skippedRAGCount > 1 ? 's' : ''} skipped RAG indexing - already exist)`;
        }
      } else if (successCount + partialCount > 0) {
        overallStatus = 'partial';
        message = `${successCount + partialCount} of ${totalFiles} file${totalFiles > 1 ? 's' : ''} processed successfully.`;
        if (partialCount > 0) {
          message += ` (${partialCount} partial)`;
        }
        if (skippedRAGCount > 0) {
          message += ` ${skippedRAGCount} file${skippedRAGCount > 1 ? 's' : ''} skipped RAG indexing.`;
        }
      } else {
        overallStatus = 'error';
        message = 'All files failed to process.';
        if (skippedRAGCount > 0) {
          message += ` ${skippedRAGCount} file${skippedRAGCount > 1 ? 's' : ''} skipped RAG indexing.`;
        }
      }

      // Determine which result to use (single file or aggregated)
      const resultToUse = files.length === 1 ? firstSuccessfulResult : aggregatedResult;

      // Include detailed status for both single and multi-file uploads
      if (resultToUse) {
        console.log('[DocumentUpload] Creating upload result data:', {
          hasDirectProcessedText: !!resultToUse.direct?.processedText,
          directProcessedTextLength: resultToUse.direct?.processedText?.length,
          hasRagProcessedText: !!resultToUse.rag?.processedText,
          ragProcessedTextLength: resultToUse.rag?.processedText?.length
        });
        
        const uploadResultData = {
          ragStatus: resultToUse.rag?.status,
          ragChunks: resultToUse.rag?.chunkCount,
          ragTokens: resultToUse.rag?.tokenCount,
          ragIndexTime: resultToUse.rag?.indexTime,
          ragProcessedText: resultToUse.rag?.processedText,
          ragError: resultToUse.rag?.error,
          directStatus: resultToUse.direct?.status,
          directTokens: resultToUse.direct?.tokenCount,
          directLoadTime: resultToUse.direct?.loadTime,
          directWarnings: resultToUse.direct?.warnings,
          directProcessedText: resultToUse.direct?.processedText,
          directError: resultToUse.direct?.error,
          hasImages: resultToUse.hasImages,
          imageCount: resultToUse.imageCount,
          fileSize: resultToUse.fileSize || (files.length === 1 ? files[0].size : files.reduce((sum, file) => sum + file.size, 0)),
        };

        setUploadStatus({
          status: overallStatus,
          message,
          ...uploadResultData,
        });

        // Call callbacks if at least one file succeeded
        if (firstSuccessfulDocumentId && (successCount + partialCount > 0)) {
          if (onUploadComplete) {
            onUploadComplete(firstSuccessfulDocumentId);
          }
          if (onUploadResult) {
            onUploadResult(uploadResultData);
          }
        }
      } else {
        setUploadStatus({
          status: overallStatus,
          message,
        });
      }

      // Clear files after successful upload
      if (overallStatus !== 'error') {
        setFiles([]);
      }
    } catch (error) {
      // Mark all files as error
      setFileStatuses(prev => prev.map(fs => ({
        ...fs,
        status: 'error' as const,
        error: error instanceof Error ? error.message : 'Upload failed'
      })));

      setUploadStatus({
        status: 'error',
        message: error instanceof Error ? error.message : 'Upload failed',
      });
    } finally {
      // Re-enable the upload button and clean up AbortController
      setIsUploading(false);
      abortControllerRef.current = null;
    }
  };

  const removeFile = (index: number) => {
    setFiles(files.filter((_, i) => i !== index));
  };

  return (
    <div className="w-full space-y-6">
      <div className="bg-unkey-gray-900 border border-unkey-gray-700 rounded-unkey-lg shadow-unkey-card p-6">
        <h2 className="text-2xl font-bold mb-4 text-white">Upload Document</h2>
        
        {/* Upload Mode Toggle */}
        <div className="mb-4">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={uploadMode === 'folder'}
              onChange={(e) => {
                setUploadMode(e.target.checked ? 'folder' : 'single');
                setFiles([]);
                setUploadStatus({ status: 'idle' });
                setIsUploading(false);
                setFileStatuses([]);
              }}
              className="w-4 h-4 text-unkey-teal-500 bg-unkey-gray-850 border-unkey-gray-600 rounded focus:ring-unkey-teal-500 focus:ring-2"
            />
            <span className="text-sm text-unkey-gray-200">Upload entire folder</span>
          </label>
        </div>
        
        {/* Drag and Drop Area */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`
            border-2 border-dashed rounded-unkey-md p-8 text-center cursor-pointer
            transition-all duration-200
            ${isDragging
              ? 'border-unkey-teal-500 bg-unkey-gray-850 shadow-[0_0_20px_rgba(20,184,166,0.15)]'
              : 'border-unkey-gray-600 bg-unkey-gray-850 hover:border-unkey-teal-500 hover:shadow-[0_0_15px_rgba(20,184,166,0.1)]'
            }
          `}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={UPLOAD_ACCEPT_ATTRIBUTE}
            multiple
            {...(uploadMode === 'folder' ? { webkitdirectory: '' } : {})}
            onChange={handleFileSelect}
            className="hidden"
            aria-label="File upload"
          />
          
          <div className="space-y-2">
            <svg
              className="mx-auto h-12 w-12 text-unkey-gray-500"
              stroke="currentColor"
              fill="none"
              viewBox="0 0 48 48"
              aria-hidden="true"
            >
              <path
                d="M28 8H12a4 4 0 00-4 4v20m32-12v8m0 0v8a4 4 0 01-4 4H12a4 4 0 01-4-4v-4m32-4l-3.172-3.172a4 4 0 00-5.656 0L28 28M8 32l9.172-9.172a4 4 0 015.656 0L28 28m0 0l4 4m4-24h8m-4-4v8m-12 4h.02"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            
            {files.length > 0 ? (
              <p className="text-sm text-unkey-gray-300">
                <span className="font-medium text-unkey-teal-500">
                  {files.length} file{files.length > 1 ? 's' : ''} selected
                </span>
                <br />
                Click to change {uploadMode === 'folder' ? 'folder' : 'files'}
              </p>
            ) : (
              <p className="text-sm text-unkey-gray-300">
                <span className="font-medium text-unkey-teal-500">Click to upload</span> or drag and drop
                <br />
                {uploadMode === 'folder' ? 'Folder with ' : ''}TXT, MD, PDF, DOCX, DOC files
                {uploadMode === 'single' && <span className="text-unkey-gray-400"> (multi-select enabled)</span>}
              </p>
            )}
          </div>
        </div>

        {/* File List Display */}
        {files.length > 0 && (
          <div className="mt-4 p-4 border border-unkey-gray-700 rounded-unkey-md bg-unkey-gray-850">
            <h3 className="font-semibold mb-2 text-white">
              Selected Files ({files.length})
            </h3>
            <div className="max-h-60 overflow-y-auto space-y-1">
              {files.map((file, index) => (
                <div key={index} className="flex items-center justify-between text-sm py-1">
                  <span className="truncate text-unkey-gray-300 flex-1">
                    {(file as any).webkitRelativePath || file.name}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFile(index);
                    }}
                    className="text-red-400 hover:text-red-300 ml-2 px-2"
                    aria-label="Remove file"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <div className="mt-2 text-sm text-unkey-gray-400">
              Total size: {formatFileSize(files.reduce((sum, f) => sum + f.size, 0))}
            </div>
          </div>
        )}

        {/* Overwrite Checkbox */}
        {files.length > 0 && (
          <div className="mt-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={overwriteExisting}
                onChange={(e) => setOverwriteExisting(e.target.checked)}
                disabled={isUploading}
                className="w-4 h-4 text-unkey-teal-500 bg-unkey-gray-850 border-unkey-gray-600 rounded focus:ring-unkey-teal-500 focus:ring-2 disabled:opacity-50 disabled:cursor-not-allowed"
              />
              <span className="text-sm text-unkey-gray-200">
                Overwrite existing files
              </span>
            </label>
            <p className="text-xs text-unkey-gray-400 mt-1 ml-6">
              If unchecked, files with existing names will be skipped
            </p>
          </div>
        )}

        {/* Concurrency Control */}
        {files.length > 1 && (
          <div className="mt-4">
            <label className="block text-sm font-medium text-unkey-gray-200 mb-2">
              Process documents:
            </label>
            <select
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value) as 1 | 2 | 3 | 4)}
              disabled={isUploading}
              className="w-full px-3 py-2 bg-unkey-gray-850 border border-unkey-gray-600 rounded-unkey-md text-unkey-gray-200 focus:outline-none focus:ring-2 focus:ring-unkey-teal-500 focus:border-transparent disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value={1}>1 at a time (sequential)</option>
              <option value={2}>2 at a time</option>
              <option value={3}>3 at a time</option>
              <option value={4}>4 at a time (default)</option>
            </select>
            <p className="text-xs text-unkey-gray-400 mt-1">
              Higher concurrency processes files faster but uses more system resources
            </p>
          </div>
        )}

        {/* Upload and Cancel Buttons */}
        <div className="mt-6 flex gap-3">
          <button
            onClick={handleUpload}
            disabled={files.length === 0 || isUploading}
            className="flex-1 bg-white text-black py-3 px-4 rounded-unkey-md hover:bg-unkey-gray-100 disabled:bg-unkey-gray-700 disabled:text-unkey-gray-500 disabled:cursor-not-allowed transition-all duration-200 font-medium"
          >
            {isUploading
              ? 'Processing...'
              : `Upload and Process ${files.length > 0 ? `(${files.length} file${files.length > 1 ? 's' : ''})` : ''}`}
          </button>
          
          {isUploading && (
            <button
              onClick={handleCancelUpload}
              className="px-6 py-3 bg-red-600 text-white rounded-unkey-md hover:bg-red-700 transition-all duration-200 font-medium"
              title="Cancel upload"
            >
              Cancel
            </button>
          )}
        </div>

        {/* Streaming Progress Display moved to IngestTab for full-width layout */}

        {/* Results Display (After Streaming Complete) */}
        {!streamingProgress && uploadStatus.status !== 'idle' && uploadStatus.status !== 'uploading' && files.length === 0 && (
          <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-4">
            <RagUploadResult
              status={uploadStatus.ragStatus}
              chunkCount={uploadStatus.ragChunks}
              tokenCount={uploadStatus.ragTokens}
              indexTime={uploadStatus.ragIndexTime}
              processedText={uploadStatus.ragProcessedText}
              error={uploadStatus.ragError}
              hasImages={uploadStatus.hasImages}
              imageCount={uploadStatus.imageCount}
              fileSize={uploadStatus.fileSize}
            />
            <HybridUploadResult
              status={uploadStatus.directStatus}
              tokenCount={uploadStatus.directTokens}
              loadTime={uploadStatus.directLoadTime}
              warnings={uploadStatus.directWarnings}
              processedText={uploadStatus.directProcessedText}
              error={uploadStatus.directError}
              hasImages={uploadStatus.hasImages}
              imageCount={uploadStatus.imageCount}
              fileSize={uploadStatus.fileSize}
            />
          </div>
        )}

        {/* Per-File Status Display (Multi-File Uploads) */}
        {isUploading && fileStatuses.length > 0 && (
          <div className="mt-4 p-4 border border-unkey-gray-700 rounded-unkey-md bg-unkey-gray-850">
            <h3 className="font-semibold text-white mb-4">Upload Progress</h3>
            
            {/* Marching Boxes Progress Indicator */}
            <div className="mb-4">
              <ProcessingProgressIndicator
                totalFiles={fileStatuses.length}
                completedFiles={fileStatuses.filter(fs =>
                  fs.status === 'success' || fs.status === 'partial' || fs.status === 'error'
                ).length}
                processingFiles={fileStatuses.filter(fs => fs.status === 'processing').length}
                isActive={isUploading}
              />
            </div>
            <div className="max-h-80 overflow-y-auto space-y-2">
              {fileStatuses.map((fileStatus, index) => (
                <div
                  key={index}
                  className="flex items-center gap-3 p-2 rounded bg-unkey-gray-900 border border-unkey-gray-700"
                >
                  <div className="flex-shrink-0">
                    {fileStatus.status === 'pending' && (
                      <div className="w-5 h-5 rounded-full border-2 border-gray-400" />
                    )}
                    {fileStatus.status === 'processing' && (
                      <div className="w-5 h-5">
                        <Spinner size="md" className="text-blue-500" />
                      </div>
                    )}
                    {fileStatus.status === 'success' && (
                      <div className="w-5 h-5 rounded-full bg-green-500 flex items-center justify-center">
                        <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"></path>
                        </svg>
                      </div>
                    )}
                    {fileStatus.status === 'partial' && (
                      <div className="w-5 h-5 rounded-full bg-yellow-500 flex items-center justify-center">
                        <span className="text-white text-xs font-bold">!</span>
                      </div>
                    )}
                    {fileStatus.status === 'error' && (
                      <div className="w-5 h-5 rounded-full bg-red-500 flex items-center justify-center">
                        <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path>
                        </svg>
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm truncate text-unkey-gray-200">
                      {(fileStatus.file as any).webkitRelativePath || fileStatus.file.name}
                    </div>
                    {fileStatus.status === 'partial' && (
                      <div className="text-xs text-yellow-400 mt-1">
                        {fileStatus.ragStatus === 'success' ? 'RAG succeeded, Direct failed' : 'Direct succeeded, RAG failed'}
                      </div>
                    )}
                    {fileStatus.error && (
                      <div className="text-xs text-red-400 mt-1 truncate">
                        {fileStatus.error}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Status Display */}
        {uploadStatus.status !== 'idle' && (
          <div className={`
            mt-4 p-4 rounded-unkey-md border transition-all duration-200
            ${uploadStatus.status === 'success' ? 'bg-unkey-teal-500/10 border-unkey-teal-500/30' : ''}
            ${uploadStatus.status === 'partial' ? 'bg-yellow-500/10 border-yellow-500/30' : ''}
            ${uploadStatus.status === 'error' ? 'bg-red-500/10 border-red-500/30' : ''}
            ${uploadStatus.status === 'uploading' || uploadStatus.status === 'processing' ? 'bg-unkey-teal-500/10 border-unkey-teal-500/30' : ''}
          `}>
            <div className="flex items-start">
              {uploadStatus.status === 'success' && (
                <svg className="h-5 w-5 text-unkey-teal-500 mt-0.5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
              )}
              {uploadStatus.status === 'partial' && (
                <svg className="h-5 w-5 text-yellow-500 mt-0.5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                </svg>
              )}
              {uploadStatus.status === 'error' && (
                <svg className="h-5 w-5 text-red-500 mt-0.5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                </svg>
              )}
              {(uploadStatus.status === 'uploading' || uploadStatus.status === 'processing') && (
                <Spinner size="md" className="text-unkey-teal-500 mt-0.5 mr-2" />
              )}
              
              <div className="flex-1">
                <p className={`text-sm font-medium
                  ${uploadStatus.status === 'success' ? 'text-unkey-teal-400' : ''}
                  ${uploadStatus.status === 'partial' ? 'text-yellow-400' : ''}
                  ${uploadStatus.status === 'error' ? 'text-red-400' : ''}
                  ${uploadStatus.status === 'uploading' || uploadStatus.status === 'processing' ? 'text-unkey-teal-400' : ''}
                `}>
                  {uploadStatus.message}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Skipped RAG Files Display */}
        {skippedFiles.length > 0 && !isUploading && (
          <div className="mt-4 p-4 border border-blue-500/30 rounded-unkey-md bg-blue-500/10">
            <h3 className="font-semibold text-blue-400 mb-2">
              RAG Indexing Skipped ({skippedFiles.length})
            </h3>
            <p className="text-sm text-blue-300 mb-2">
              The following files already exist in OpenSearch and were not re-indexed, but were still processed for Hybrid approach:
            </p>
            <div className="max-h-40 overflow-y-auto space-y-1">
              {skippedFiles.map((filename, index) => (
                <div key={index} className="text-sm text-blue-200 flex items-center gap-2">
                  <svg className="w-4 h-4 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
                  </svg>
                  <span className="truncate">{filename}</span>
                </div>
              ))}
            </div>
            <p className="text-xs text-blue-300 mt-2">
              Enable &quot;Overwrite existing files&quot; to re-index these files in OpenSearch.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// Made with Bob