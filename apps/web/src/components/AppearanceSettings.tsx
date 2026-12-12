import { useId, useMemo, useState } from 'react';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import TextField from '@mui/material/TextField';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import { Link } from 'react-router';
import { resolveTheme, type ThemeSetting } from '@saha/ui/theme';
import { M3Radio, M3Switch } from '../design-system/material3/components';
import { buildM3ColorRoles, M3_PALETTES } from '../design-system/material3/tokens';
import { useAnnouncer } from '../stores/announcer';
import { useSettings, type M3Palette } from '../stores/settings';

const COLOUR_SCHEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System default' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function resolveAppTheme(theme: ThemeSetting): 'light' | 'dark' {
  const prefersDark =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false;
  return resolveTheme(theme, prefersDark);
}

/**
 * Live interactive Material Design 3 preview card inside Settings -> Appearance.
 * Uses real @mui/material components colored with HCT tonal tokens so learners can inspect
 * buttons, cards, navigation indicators, inputs, and selected chips before or while switching.
 */
function M3LivePreview({ palette }: { palette: M3Palette }) {
  const theme = useSettings((s) => s.theme);
  const contrast = useSettings((s) => s.contrast);
  const contrastLevel = useSettings((s) => s.contrastLevel);
  const [selectedChip, setSelectedChip] = useState<'active' | 'saved'>('active');
  const [sampleText, setSampleText] = useState("Ohm's law voltage");

  const resolvedMode = resolveAppTheme(theme);
  const contrastFloat =
    contrast === 'high' || contrastLevel >= 5
      ? 0.85
      : contrastLevel === 1
        ? -0.15
        : (contrastLevel - 2) * 0.25;

  const roles = useMemo(
    () => buildM3ColorRoles(palette, resolvedMode, contrastFloat),
    [palette, resolvedMode, contrastFloat],
  );

  return (
    <div
      className="m3-live-preview"
      aria-label="Material Design 3 live interface preview"
      style={{
        backgroundColor: roles.surfaceContainer,
        borderColor: roles.outlineVariant,
        color: roles.onSurface,
      }}
    >
      <div className="m3-live-preview__nav" aria-label="Preview navigation">
        <span
          className="m3-live-preview__nav-pill"
          style={{
            backgroundColor: roles.secondaryContainer,
            color: roles.onSecondaryContainer,
          }}
        >
          Self-Learning
        </span>
        <span
          className="m3-live-preview__nav-pill"
          style={{
            color: roles.onSurfaceVariant,
          }}
        >
          Diagrams
        </span>
        <span
          className="m3-live-preview__nav-pill"
          style={{
            color: roles.onSurfaceVariant,
          }}
        >
          Progress
        </span>
      </div>

      <Card
        variant="outlined"
        sx={{
          borderRadius: '16px',
          backgroundColor: roles.surfaceContainerLow,
          borderColor: roles.outlineVariant,
          color: roles.onSurface,
        }}
      >
        <CardContent sx={{ display: 'grid', gap: 1.5, '&:last-child': { pb: 2 } }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <strong style={{ fontSize: '0.95rem' }}>Electrical Circuit · Preview Card</strong>
            <Chip
              size="small"
              icon={
                <CheckCircleRoundedIcon sx={{ color: `${roles.onTertiaryContainer} !important` }} />
              }
              label="Selected"
              onClick={() => {
                setSelectedChip((prev) => (prev === 'active' ? 'saved' : 'active'));
              }}
              sx={{
                backgroundColor:
                  selectedChip === 'active' ? roles.tertiaryContainer : roles.secondaryContainer,
                color:
                  selectedChip === 'active'
                    ? roles.onTertiaryContainer
                    : roles.onSecondaryContainer,
              }}
            />
          </div>
          <TextField
            size="small"
            label="Search diagram labels"
            value={sampleText}
            onChange={(e) => {
              setSampleText(e.target.value);
            }}
            sx={{
              '& .MuiOutlinedInput-root': {
                borderRadius: '12px',
                backgroundColor: roles.surface,
                color: roles.onSurface,
                '& fieldset': { borderColor: roles.outline },
                '&.Mui-focused fieldset': { borderColor: roles.primary, borderWidth: 2 },
              },
              '& .MuiInputLabel-root': { color: roles.onSurfaceVariant },
            }}
          />
          <div className="m3-live-preview__buttons">
            <Button
              variant="contained"
              size="small"
              sx={{
                borderRadius: '9999px',
                textTransform: 'none',
                backgroundColor: roles.primary,
                color: roles.onPrimary,
                '&:hover': { backgroundColor: roles.primary },
              }}
            >
              Filled action
            </Button>
            <Button
              variant="contained"
              size="small"
              sx={{
                borderRadius: '9999px',
                textTransform: 'none',
                backgroundColor: roles.secondaryContainer,
                color: roles.onSecondaryContainer,
                boxShadow: 'none',
                '&:hover': { backgroundColor: roles.secondaryContainer, boxShadow: 'none' },
              }}
            >
              Tonal
            </Button>
            <Button
              variant="outlined"
              size="small"
              sx={{
                borderRadius: '9999px',
                textTransform: 'none',
                borderColor: roles.outline,
                color: roles.primary,
              }}
            >
              Outlined
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * Settings -> Appearance -> Interface style section.
 * Exposes the prominent Material Design 3 switch, colour scheme selector, HCT tonal palette
 * picker, and live Material 3 interactive preview.
 */
export function AppearanceSettings({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
  const id = useId();
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const SubHeading = headingLevel === 2 ? 'h3' : 'h4';

  const uiStyle = useSettings((s) => s.uiStyle);
  const m3Palette = useSettings((s) => s.m3Palette);
  const theme = useSettings((s) => s.theme);
  const update = useSettings((s) => s.update);
  const announce = useAnnouncer((s) => s.announce);

  const isM3 = uiStyle === 'm3';

  return (
    <section aria-labelledby={`${id}-appearance`} className="form">
      <Heading id={`${id}-appearance`}>Appearance</Heading>

      <div className="m3-appearance-card" role="group" aria-labelledby={`${id}-style-heading`}>
        <SubHeading id={`${id}-style-heading`}>
          <PaletteOutlinedIcon
            fontSize="small"
            aria-hidden="true"
            style={{ verticalAlign: 'text-bottom', marginRight: 6 }}
          />
          Interface style
        </SubHeading>

        <M3Switch
          id={`${id}-m3-switch`}
          label="Use Material Design 3"
          description="Apply Google's Material Design 3 visual style throughout SAHA."
          ariaDescribedBy={`${id}-style-heading`}
          checked={isM3}
          forceM3
          onChange={(checked) => {
            const next = checked ? 'm3' : 'classic';
            update({ uiStyle: next });
            announce(
              next === 'm3'
                ? 'Material Design 3 interface enabled across SAHA.'
                : 'Restored original SAHA interface.',
            );
          }}
        />

        {isM3 && (
          <>
            <fieldset className="field">
              <legend>Colour scheme</legend>
              <div className="choice-list">
                {COLOUR_SCHEMES.map((opt) => (
                  <M3Radio
                    key={opt.value}
                    name={`${id}-m3-scheme`}
                    value={opt.value}
                    label={opt.label}
                    checked={theme === opt.value}
                    onChange={() => {
                      update({ theme: opt.value });
                      announce(`Colour scheme set to ${opt.label}.`);
                    }}
                  />
                ))}
              </div>
            </fieldset>

            <fieldset className="field">
              <legend>Colour palette</legend>
              <div className="m3-palette-grid">
                {M3_PALETTES.map((opt) => {
                  const selected = m3Palette === opt.id;
                  const sampleRoles = buildM3ColorRoles(opt.id, resolveAppTheme(theme), 0);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`m3-palette-option${selected ? ' is-selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => {
                        update({ m3Palette: opt.id });
                        announce(`${opt.label} selected.`);
                      }}
                    >
                      <span className="m3-palette-swatches" aria-hidden="true">
                        <span
                          className="m3-palette-swatch"
                          style={{ backgroundColor: sampleRoles.primary }}
                        />
                        <span
                          className="m3-palette-swatch"
                          style={{ backgroundColor: sampleRoles.secondaryContainer }}
                        />
                        <span
                          className="m3-palette-swatch"
                          style={{ backgroundColor: sampleRoles.tertiaryContainer }}
                        />
                      </span>
                      <strong>{opt.label}</strong>
                      <span className="field__hint">{opt.description}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          </>
        )}

        <div>
          <p className="field__hint" style={{ marginBottom: '0.5rem' }}>
            {isM3
              ? 'Live Material Design 3 preview (active across SAHA):'
              : 'Preview of Material Design 3 (switch on above to apply across SAHA):'}
          </p>
          <M3LivePreview palette={m3Palette} />
          <p className="field__hint" style={{ marginTop: '0.75rem' }}>
            <Link to="/ui-showcase">Open Material Design 3 component showcase</Link>
          </p>
        </div>
      </div>
    </section>
  );
}
