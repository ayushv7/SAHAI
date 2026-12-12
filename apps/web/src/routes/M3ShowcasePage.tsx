import { useId, useState } from 'react';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import SearchRounded from '@mui/icons-material/SearchRounded';
import SettingsRounded from '@mui/icons-material/SettingsRounded';
import {
  M3Button,
  M3Card,
  M3Checkbox,
  M3Chip,
  M3Dialog,
  M3IconButton,
  M3Menu,
  M3Progress,
  M3Radio,
  M3SegmentedButton,
  M3Select,
  M3Slider,
  M3Switch,
  M3Tabs,
  M3TextField,
  M3Tooltip,
} from '../design-system/material3/components';
import { PageHeader } from '../components/PageHeader';

/**
 * Complete Google Material Design 3 component showcase covering all SAHA interactive primitives
 * and component states (default, hover, focus, selected, indeterminate, disabled, error, loading).
 */
export function M3ShowcasePage() {
  const id = useId();
  const [checkA, setCheckA] = useState(true);
  const [checkB, setCheckB] = useState(false);
  const [checkInd, setCheckInd] = useState(true);
  const [radioVal, setRadioVal] = useState('selected');
  const [switchOn, setSwitchOn] = useState(true);
  const [switchOff, setSwitchOff] = useState(false);
  const [sliderDisc, setSliderDisc] = useState(3);
  const [sliderCont, setSliderCont] = useState(64);
  const [textVal, setTextVal] = useState("Ohm's law");
  const [selectVal, setSelectVal] = useState('local');
  const [segVal, setSegVal] = useState<'local' | 'cloud'>('local');
  const [tabVal, setTabVal] = useState<'overview' | 'parts' | 'wires'>('overview');
  const [chipSelected, setChipSelected] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <>
      <PageHeader title="Material Design 3 Showcase" eyebrow="Design system">
        <p className="lede">
          Unified SAHA Material 3 primitives and interactive states rendered with our shared token
          system without default OS form chrome or horizontal overflow.
        </p>
      </PageHeader>

      <div className="m3-showcase-grid">
        <M3Card variant="outlined" forceM3>
          <h2>Checkboxes &amp; Radios</h2>
          <div className="choice-list" role="group" aria-label="Checkbox states">
            <M3Checkbox forceM3 checked={checkA} label="Checked" onChange={setCheckA} />
            <M3Checkbox forceM3 checked={checkB} label="Unchecked" onChange={setCheckB} />
            <M3Checkbox
              forceM3
              checked={checkInd}
              indeterminate
              label="Indeterminate"
              onChange={setCheckInd}
            />
            <M3Checkbox forceM3 checked disabled label="Disabled" onChange={() => undefined} />
          </div>
          <fieldset className="field" style={{ marginTop: 12 }}>
            <legend>Radio states</legend>
            <div className="choice-list">
              <M3Radio
                forceM3
                name={`${id}-r`}
                value="selected"
                label="Selected"
                checked={radioVal === 'selected'}
                onChange={() => {
                  setRadioVal('selected');
                }}
              />
              <M3Radio
                forceM3
                name={`${id}-r`}
                value="unselected"
                label="Unselected"
                checked={radioVal === 'unselected'}
                onChange={() => {
                  setRadioVal('unselected');
                }}
              />
              <M3Radio
                forceM3
                name={`${id}-r`}
                value="disabled"
                label="Disabled"
                checked={false}
                disabled
                onChange={() => undefined}
              />
            </div>
          </fieldset>
        </M3Card>

        <M3Card variant="elevated" forceM3>
          <h2>Switches &amp; Sliders</h2>
          <div style={{ display: 'grid', gap: 12 }}>
            <M3Switch
              id={`${id}-sw-on`}
              forceM3
              label="Selected switch (thumb check)"
              checked={switchOn}
              onChange={setSwitchOn}
            />
            <M3Switch
              id={`${id}-sw-off`}
              forceM3
              label="Unselected switch"
              checked={switchOff}
              onChange={setSwitchOff}
            />
            <M3Switch
              id={`${id}-sw-dis`}
              forceM3
              label="Disabled switch"
              checked
              disabled
              onChange={() => undefined}
            />
            <M3Slider
              id={`${id}-sl-disc`}
              forceM3
              label="Discrete comfort level"
              value={sliderDisc}
              min={1}
              max={5}
              step={1}
              marks
              onChange={setSliderDisc}
            />
            <M3Slider
              id={`${id}-sl-cont`}
              forceM3
              label="Continuous volume"
              value={sliderCont}
              min={0}
              max={100}
              step={1}
              marks={false}
              valueText={(v) => `${v}%`}
              onChange={setSliderCont}
            />
          </div>
        </M3Card>

        <M3Card variant="outlined" forceM3>
          <h2>Text Fields &amp; Select Menus</h2>
          <div style={{ display: 'grid', gap: 14 }}>
            <M3TextField
              id={`${id}-tf1`}
              forceM3
              label="Outlined search field"
              value={textVal}
              leadingIcon={<SearchRounded fontSize="small" aria-hidden="true" />}
              hint="Searches analyzed diagram labels"
              onChange={(e) => {
                setTextVal(e.target.value);
              }}
            />
            <M3TextField
              id={`${id}-tf2`}
              forceM3
              label="Validation error state"
              value=""
              errorText="Enter a valid question before submitting."
              onChange={() => undefined}
            />
            <M3Select
              id={`${id}-sel`}
              forceM3
              label="Diagram inference engine"
              value={selectVal}
              options={[
                { value: 'local', label: 'Local analysis (Qwen3-VL)' },
                { value: 'cloud', label: 'Cloud analysis (OpenRouter Free)' },
              ]}
              onChange={setSelectVal}
            />
          </div>
        </M3Card>

        <M3Card variant="filled" forceM3>
          <h2>Buttons, Chips, Segmented &amp; Menus</h2>
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="button-row">
              <M3Button forceM3 variant="filled">
                Filled
              </M3Button>
              <M3Button forceM3 variant="tonal">
                Tonal
              </M3Button>
              <M3Button forceM3 variant="outlined">
                Outlined
              </M3Button>
              <M3Button forceM3 variant="text">
                Text
              </M3Button>
              <M3Button forceM3 variant="filled" loading>
                Loading
              </M3Button>
              <M3Button forceM3 variant="tonal" disabled>
                Disabled
              </M3Button>
              <M3Tooltip title="Open visual settings">
                <M3IconButton forceM3 aria-label="Settings showcase icon">
                  <SettingsRounded fontSize="small" />
                </M3IconButton>
              </M3Tooltip>
            </div>

            <div className="button-row">
              <M3Chip
                forceM3
                label="Filter chip (selected)"
                selected={chipSelected}
                onClick={() => {
                  setChipSelected((v) => !v);
                }}
              />
              <M3Chip
                forceM3
                label="Assist chip"
                icon={<InfoOutlinedIcon fontSize="small" aria-hidden="true" />}
                onClick={() => {
                  setDialogOpen(true);
                }}
              />
            </div>

            <M3SegmentedButton
              label="Analysis mode showcase"
              value={segVal}
              options={[
                { value: 'local', label: 'Local analysis' },
                { value: 'cloud', label: 'Cloud analysis' },
              ]}
              onChange={setSegVal}
            />

            <M3Menu
              forceM3
              buttonLabel="Open M3 Menu"
              items={[
                { id: '1', label: 'Read overview', onSelect: () => undefined },
                { id: '2', label: 'Inspect relationships', onSelect: () => undefined },
              ]}
            />
          </div>
        </M3Card>

        <M3Card variant="outlined" forceM3>
          <h2>Tabs, Progress &amp; Dialogs</h2>
          <div style={{ display: 'grid', gap: 14 }}>
            <M3Tabs
              label="Showcase sections"
              value={tabVal}
              tabs={[
                { value: 'overview', label: 'Overview' },
                { value: 'parts', label: 'Components' },
                { value: 'wires', label: 'Relationships' },
              ]}
              onChange={setTabVal}
            />
            <M3Progress variant="linear" value={68} label="Determinate linear progress" />
            <M3Progress variant="linear" label="Indeterminate progress" />
            <div className="button-row">
              <M3Progress variant="circular" label="Circular loader" />
              <M3Button
                forceM3
                variant="tonal"
                onClick={() => {
                  setDialogOpen(true);
                }}
              >
                Open M3 Dialog
              </M3Button>
            </div>
          </div>
        </M3Card>
      </div>

      <M3Dialog
        open={dialogOpen}
        forceM3
        title="Material Design 3 Dialog"
        onClose={() => {
          setDialogOpen(false);
        }}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <M3Button
              forceM3
              variant="text"
              onClick={() => {
                setDialogOpen(false);
              }}
            >
              Cancel
            </M3Button>
            <M3Button
              forceM3
              variant="filled"
              onClick={() => {
                setDialogOpen(false);
              }}
            >
              Confirm
            </M3Button>
          </div>
        }
      >
        <p>
          Dialogs use 28px Extra Large container geometry, Surface Container High background, clean
          keyboard focus trapping, and Escape dismissal.
        </p>
      </M3Dialog>
    </>
  );
}
