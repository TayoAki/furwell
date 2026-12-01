import React from "react";
import { Composition } from "remotion";
import { DURATION, Film, FilmVertical } from "./Film";

export const Root: React.FC = () => (
  <>
    <Composition id="ProductFilm" component={Film} width={1920} height={1080} fps={60} durationInFrames={Math.round(DURATION * 60)} />
    <Composition id="ProductFilmAnimatic" component={Film} width={1920} height={1080} fps={30} durationInFrames={Math.round(DURATION * 30)} />
    <Composition id="ProductFilmVertical" component={FilmVertical} width={1080} height={1920} fps={30} durationInFrames={Math.round(DURATION * 30)} />
  </>
);
