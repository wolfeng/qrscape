'use client';

import { useEffect, useState } from 'react';
import { siteConfig } from '@/lib/site-config';

import {
  CityLoading,
  HiddenCity,
  RESULT_DEFAULT_CONTENT,
} from '@/components/hidden-city';

export function ResultCityPage() {
  const [content, setContent] = useState(RESULT_DEFAULT_CONTENT);
  const [showTitle, setShowTitle] = useState(true);
  const [paramsReady, setParamsReady] = useState(false);
  const [skipScene, setSkipScene] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedContent = params.get('content') ?? params.get('url');
    const trimmedContent = requestedContent?.trim();

    setSkipScene(params.get('scene') === 'off');
    setContent(trimmedContent || RESULT_DEFAULT_CONTENT);
    setShowTitle(!trimmedContent);
    setParamsReady(true);
  }, []);

  if (!paramsReady) {
    return <CityLoading />;
  }

  if (skipScene) {
    return (
      <main className="grid min-h-svh place-items-center bg-[#cbd0ca] p-6 text-[#26372e]">
        <div className="max-w-sm text-center">
          <h1 className="text-2xl font-semibold">
            {siteConfig.sign.chinese} · {siteConfig.sign.english}
          </h1>
          <p className="mt-4">诊断模式：已暂停三维场景。</p>
          <p className="mt-2 text-sm">
            请停留片刻，观察页面是否仍会自动重新载入。
          </p>
        </div>
      </main>
    );
  }

  return (
    <HiddenCity
      mode="result"
      initialContent={content}
      showResultTitle={showTitle}
    />
  );
}
