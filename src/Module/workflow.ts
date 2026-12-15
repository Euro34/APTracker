export function updateStatus(Id: string, status: string) {
    const statusElement = document.querySelectorAll(`#${Id}`);
    if (!statusElement) {
        console.error(`Status element with ID ${Id} not found.`);
        return;
    }
    statusElement.forEach((element) => {
        element.classList.remove("inprogress", "done");
        if (status != "") {
            element.classList.add(status);
        }
    });
    updateProgressBar();
    updateCalculateButton();
    updateCurrentStepDescription();
}

// Show the first workflow step that is not done, using its short description from the sidebar
function updateCurrentStepDescription() {
    const description = document.getElementById("description");
    if (!description) return;

    const step = document.querySelector<HTMLElement>(".workflow .step:not(.done)");
    const label = document.createElement("strong");
    if (step) {
        label.textContent = "Current step:";
        const text = step.querySelector(".step-desc")?.textContent?.trim() ?? "";
        description.replaceChildren(label, ` ${text}`);
    } else {
        label.textContent = "All steps done:";
        description.replaceChildren(label, " View the table or the 3D visualization.");
    }
}

function updateProgressBar() {
    const progressText = document.getElementById("progress-label");
    const progressBar = document.getElementById("progress-bar");
    if (!progressText) {
        console.error("Progress text elements not found.");
        return;
    }
    if (!progressBar) {
        console.error("Progress bar elements not found.");
        return;
    }

    const totalSteps = document.querySelectorAll(".workflow .step").length;
    const completedSteps = document.querySelectorAll(".workflow .step.done").length;

    const progress = (completedSteps / totalSteps) * 100;
    if (progress == 100) {
        progressBar.classList.add("completed");
    }

    progressText.textContent = `${completedSteps}/${totalSteps}`;
    progressBar.style.setProperty("--level", `${progress}%`);
}

function updateCalculateButton() {
    const calculateButton = document.getElementById("calculate");
    if (!calculateButton) {
        console.error("Calculate button not found.");
        return;
    }
    
    const totalSteps = document.querySelectorAll(".workflow .step").length;
    const completedSteps = document.querySelectorAll(".workflow .step.done").length;
    if (completedSteps >= totalSteps-1) {
        calculateButton.classList.remove("locked");
    } else {
        calculateButton.classList.add("locked");
    }
}

// Initialize progress bar on page load
document.addEventListener("DOMContentLoaded", () => {
    updateProgressBar();
    updateCurrentStepDescription();
});
