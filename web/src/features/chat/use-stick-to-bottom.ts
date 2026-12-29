import { useCallback, useLayoutEffect, useRef } from "react";

const RELEASE_DISTANCE = 48;

/** Follows new content only while the reader is at the bottom; scrolling up releases the follow. */
export function useStickToBottom(resetKey: unknown, active = true) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stuck = useRef(active);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;
    const follow = () => { if (stuck.current) scroller.scrollTop = scroller.scrollHeight; };
    const observer = new ResizeObserver(follow);
    observer.observe(content);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    stuck.current = active;
    const scroller = scrollRef.current;
    if (scroller) scroller.scrollTop = active ? scroller.scrollHeight : 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- finishing in view must not move what is being read
  }, [resetKey]);

  const onScroll = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    stuck.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < RELEASE_DISTANCE;
  }, []);
  const stick = useCallback(() => { stuck.current = true; }, []);
  const release = useCallback(() => { stuck.current = false; }, []);

  return { scrollRef, contentRef, onScroll, stick, release };
}
