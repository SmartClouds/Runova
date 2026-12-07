// @vitest-environment jsdom
import { createBlankBlueprint, type Project } from '@runova/core';
import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBlueprintStepStore } from '@/stores/blueprintStepStore';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { BlueprintTab } from './BlueprintTab';
import { BLUEPRINT_WIZARD_STEPS } from './wizardSteps';

/**
 * The Blueprint is filled in over days, one step at a time, so coming back to a project should
 * land on the step the user left rather than on Idea every time.
 */

vi.mock('./useBlueprint', () => {
  const mutation = { mutate: vi.fn(), isPending: false };
  return {
    useProjectBlueprint: (project: Project) => ({
      blueprint: createBlankBlueprint(`b-${project.id}`, project.id),
      isLoading: false,
      presets: [],
      agentFile: null,
      saveSection: mutation,
      setIncludeInAgentFile: mutation,
      setDocsFolder: mutation,
      setConfirmBeforeWriting: mutation,
      setRelay: mutation,
      saveFinalPrompt: mutation,
      pickAttachments: mutation,
      addAttachment: mutation,
      pendingInserts: [],
      clearPendingInserts: vi.fn(),
      renameAttachment: mutation,
      removeAttachment: mutation,
      generate: vi.fn(),
      cancelGenerate: vi.fn(),
      generateStage: 'idle',
    }),
  };
});
vi.mock('./BlueprintRelayBanner', () => ({ BlueprintRelayBanner: () => null }));
vi.mock('./BlueprintRevisionsDialog', () => ({ BlueprintRevisionsDialog: () => null }));
vi.mock('./BlueprintReviewStep', () => ({
  BlueprintReviewStep: () => <div data-testid="open-step">review</div>,
}));
vi.mock('./BlueprintStepEditor', () => ({
  BlueprintStepEditor: ({ stepId }: { stepId: string }) => (
    <div data-testid="open-step">{stepId}</div>
  ),
}));

function project(id: string): Project {
  return { id, name: id, folderPath: `/work/${id}` } as unknown as Project;
}

function label(id: string): string {
  const entry = BLUEPRINT_WIZARD_STEPS.find((step) => step.id === id);
  if (!entry) throw new Error(`no step ${id}`);
  return entry.label;
}

function openStep(): string | null {
  return screen.getByTestId('open-step').textContent;
}

beforeEach(() => {
  localStorage.clear();
  useBlueprintStepStore.setState(useBlueprintStepStore.getInitialState(), true);
});

describe('BlueprintTab', () => {
  it('opens on the first step the first time', () => {
    renderWithProviders(<BlueprintTab project={project('p1')} />);
    expect(openStep()).toBe('idea');
  });

  it('comes back on the step the user left', () => {
    const first = renderWithProviders(<BlueprintTab project={project('p1')} />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(label('backend')) }));
    expect(openStep()).toBe('backend');
    first.unmount();

    renderWithProviders(<BlueprintTab project={project('p1')} />);
    expect(openStep()).toBe('backend');
    expect(screen.getByRole('button', { name: new RegExp(label('backend')) })).toHaveAttribute(
      'aria-current',
      'step',
    );
  });

  it('remembers the step reached with Next too', () => {
    const first = renderWithProviders(<BlueprintTab project={project('p1')} />);
    // The rail cell also carries the step's hint, so only the Next button has the bare label.
    fireEvent.click(screen.getByRole('button', { name: label('architecture') }));
    first.unmount();

    renderWithProviders(<BlueprintTab project={project('p1')} />);
    expect(openStep()).toBe('architecture');
  });

  it('keeps a separate step for each project', () => {
    useBlueprintStepStore.getState().setStep('p1', 'review');
    useBlueprintStepStore.getState().setStep('p2', 'frontend');

    const one = renderWithProviders(<BlueprintTab project={project('p1')} />);
    expect(openStep()).toBe('review');
    one.unmount();

    const two = renderWithProviders(<BlueprintTab project={project('p2')} />);
    expect(openStep()).toBe('frontend');
    two.unmount();

    renderWithProviders(<BlueprintTab project={project('p3')} />);
    expect(openStep()).toBe('idea');
  });

  it('falls back to the first step when the saved one no longer exists', () => {
    useBlueprintStepStore.setState({ steps: { p1: 'retired-step' } });
    renderWithProviders(<BlueprintTab project={project('p1')} />);
    expect(openStep()).toBe('idea');
  });
});
